import { utcDay } from "./ledger.js"

// Keep the existing scan endpoints and KV keys independent of analytics storage.
export async function scanRoute(request, env, url, reply, now) {
  const { method } = request
  const path = url.pathname
  const setting = path === "/ai-limits"
  const increment = path === "/ai-scans/increment" && method === "POST"
  if (!setting && !increment && !(path === "/ai-scans/check" && method === "GET")) return reply({ error: "Not found" }, 404)
  const kv = env.STATS_KV
  const limits = { cgpa: 10, timetable: 1, ...await kv.get("ai_limits", "json") }
  if (setting && method === "GET") return reply(limits)
  const params = method === "POST" ? await request.json().catch(() => ({})) : Object.fromEntries(url.searchParams)
  if (setting && method === "POST") {
    for (const key of ["cgpa", "timetable"]) {
      if (Number.isFinite(params[key])) limits[key] = Math.max(0, params[key])
    }
    await kv.put("ai_limits", JSON.stringify(limits))
    return reply({ ok: true, limits })
  }
  const { userId, tool } = params
  if (!userId || !["cgpa", "timetable"].includes(tool)) return reply({ error: "Missing parameters" }, 400)
  const key = "scans:" + userId + ":" + utcDay(now) + ":" + tool
  const used = Number(await kv.get(key) || 0)
  const limit = limits[tool]
  if (!increment || used >= limit) return reply({ used, limit, allowed: used < limit }, increment ? 429 : 200)
  await kv.put(key, String(used + 1), { expirationTtl: 90000 })
  return reply({ used: used + 1, limit, allowed: true })
}

async function json(url, options) {
  const response = await fetch(url, options)
  if (!response.ok) throw new Error("Provider unavailable")
  return response.json()
}

async function analytics(env, fields) {
  const result = await json("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.CF_API_TOKEN },
    body: JSON.stringify({ query: `{ viewer { accounts(filter: { accountTag: "${env.CF_ACCOUNT_ID}" }) { ${fields} } } }` }),
  })
  if (result.errors?.length || !result.data?.viewer?.accounts?.length) throw new Error("Analytics unavailable")
  return result.data.viewer.accounts[0]
}

async function mailUsage(env, date) {
  const usage = { monthly: 0, daily: 0, live: true }
  let after
  // Resend returns newest first. Never publish a truncated page as a monthly total.
  for (let page = 0; page < 32; page++) {
    const url = new URL("https://api.resend.com/emails?limit=100")
    if (after) url.searchParams.set("after", after)
    const result = await json(url, { headers: { Authorization: "Bearer " + env.RESEND_API_KEY } })
    for (const email of result.data) {
      const day = utcDay(Date.parse(email.created_at))
      if (day < date.slice(0, 7) + "-01") return usage
      if (day === date) usage.daily++
      usage.monthly++
    }
    if (!result.has_more) return usage
    after = result.data.at(-1)?.id
    if (!after) break
  }
  throw new Error("Incomplete mail history")
}

async function executions(env) {
  const headers = { "X-Appwrite-Project": env.APPWRITE_PROJECT_ID, "X-Appwrite-Key": env.APPWRITE_API_KEY }
  const base = env.APPWRITE_ENDPOINT + "/functions"
  const data = await json(base, { headers })
  if (data.total > data.functions.length) throw new Error("Incomplete functions list")
  let count = 0
  for (const fn of data.functions) {
    const usage = await json(base + "/" + fn.$id + "/usage?range=30d", { headers })
    count += usage.executions.reduce((sum, curr) => sum + curr.value, 0)
  }
  return { count, live: true }
}

export async function liveQuotas(env, now) {
  const date = utcDay(now)
  const dayStart = date + "T00:00:00.000Z"
  const monthStart = date.slice(0, 7) + "-01T00:00:00.000Z"
  const missing = () => ({ live: false })
  const data = { resend: missing(), cloudflare: { ...missing(), kv: null }, improvmx: missing(), appwrite: missing() }
  const requests = []
  if (env.CF_ACCOUNT_ID && env.CF_API_TOKEN) {
    requests.push(analytics(env, `
      today: workersInvocationsAdaptive(limit: 10000, filter: { datetimeHour_geq: "${dayStart}" }) { sum { requests } }
      month: workersInvocationsAdaptive(limit: 10000, filter: { datetimeHour_geq: "${monthStart}" }) { sum { requests } }
    `).then(result => {
      const sum = rows => rows.reduce((n, row) => n + row.sum.requests, 0)
      Object.assign(data.cloudflare, { today: sum(result.today), monthly: sum(result.month), live: true })
    }))
    requests.push(analytics(env, `kv: kvOperationsAdaptiveGroups(limit: 100, filter: { datetime_geq: "${dayStart}" }) {
      sum { readOperations writeOperations deleteOperations listOperations }
    }`).then(result => {
      const today = { read: 0, write: 0, delete: 0, list: 0 }
      for (const row of result.kv) for (const k of Object.keys(today)) today[k] += row.sum[k + "Operations"]
      data.cloudflare.kv = { today }
    }))
  }
  if (env.RESEND_API_KEY) requests.push(mailUsage(env, date).then(usage => { data.resend = usage }))
  if (env.IMPROVMX_API_KEY) requests.push(json("https://api.improvmx.com/v3/account", {
    headers: { Authorization: "Basic " + btoa("api:" + env.IMPROVMX_API_KEY) },
  }).then(result => {
    const usage = result.account?.usage
    if (result.success && Number.isFinite(usage?.daily_sum)) {
      data.improvmx = { dailyUsed: usage.daily_sum, dailyLimit: usage.daily_limit ?? 500, live: true }
    }
  }))
  if (env.APPWRITE_API_KEY) requests.push(executions(env).then(usage => { data.appwrite = usage }))
  // One unavailable service should not turn a different provider's stats into zeros.
  await Promise.allSettled(requests)
  return data
}
