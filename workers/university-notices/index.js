const JC_BOSE_HOSTS = ["www.jcboseust.ac.in", "jcboseust.ac.in"]
const JC_BOSE_PATH = "/notice_page?type=all"
const NOTICE_LIMIT = 25
const DEFAULT_CACHE_TTL_HOURS = 6
const APPWRITE_READ_TIMEOUT_MS = 2_000
const SOURCE_TIMEOUTS_MS = [3_000, 4_000]

const HTML_ENTITIES = {
  amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
}

function decodeHtmlEntities(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, token) => {
    const name = token.toLowerCase()
    if (!name.startsWith("#")) return Object.hasOwn(HTML_ENTITIES, name) ? HTML_ENTITIES[name] : entity

    const codePoint = name.startsWith("#x")
      ? Number.parseInt(name.slice(2), 16)
      : Number.parseInt(name.slice(1), 10)
    return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity
  })
}

function textContent(html) {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim()
}

function classifyNotice(title) {
  if (/scholarship|book.?bank|merit.cum|\bnsp\b|\bsc[\s/-]*st\b|defect.applic|fee.?structure|admission.form/i.test(title))
    return "Admission"
  if (/tender|\brfq\b|purchase|quotation|procurement|supply of|\bniq\b/i.test(title))
    return "Tender"
  if (/recruit|vacanc|appoint|professor|faculty|staff|engagement|contract.basis|\bjobs?\b/i.test(title))
    return "Recruitment"
  if (/\bexam(?:s|inations?)?\b|result|date.?sheet|\bviva[\s-]+voce\b|time.?table|paper|reappear/i.test(title))
    return "Examination"
  if (/seminar|conference|workshop|symposium|lecture|ph\.?d.*pre.?submiss|pre.?ph\.?d|dissertation|webinar|internship/i.test(title))
    return "Event"
  return "General"
}

function sourceMatches(noticesUrl) {
  try {
    const url = new URL(noticesUrl)
    return url.origin === `https://${url.hostname}` && !url.username && !url.password
      && JC_BOSE_HOSTS.includes(url.hostname)
      && `${url.pathname}${url.search || "?type=all"}` === JC_BOSE_PATH
  } catch {
    return false
  }
}

function scrapeJcBose(html, pageUrl) {
  const tableStart = /<table\b[^>]*\sid\s*=\s*(?:"newtable"|'newtable'|newtable(?=[\s>]))[^>]*>/i.exec(html)
  if (!tableStart) return []

  const contentStart = tableStart.index + tableStart[0].length
  const closingTable = /<\/table\s*>/gi
  closingTable.lastIndex = contentStart
  const tableEnd = closingTable.exec(html)
  if (!tableEnd) return []

  const table = html.slice(contentStart, tableEnd.index)
  const notices = []
  const seen = new Set()
  for (const [, row] of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)]
    if (cells.length < 2) continue

    const link = cells[0][1].match(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/i)
    if (!link) continue

    const title = textContent(link[4])
    const date = textContent(cells[cells.length - 1][1])
    const href = decodeHtmlEntities(link[1] ?? link[2] ?? link[3]).trim()
    if (title.length < 3 || !date || !href || href.startsWith("#")) continue

    let url
    try {
      url = new URL(href, pageUrl)
    } catch {
      continue
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) continue

    const key = JSON.stringify([title, date, url.href])
    if (seen.has(key)) continue
    seen.add(key)
    notices.push({ title, date, url: url.href, category: classifyNotice(title) })
    if (notices.length === NOTICE_LIMIT) break
  }
  return notices
}

async function fetchOfficialNotices() {
  const failures = []
  for (const [index, host] of JC_BOSE_HOSTS.entries()) {
    const url = `https://${host}${JC_BOSE_PATH}`
    try {
      const response = await fetch(url, {
        headers: { Accept: "text/html" },
        redirect: "manual",
        signal: AbortSignal.timeout(SOURCE_TIMEOUTS_MS[index]),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)

      const notices = scrapeJcBose(await response.text(), url)
      if (!notices.length) throw new Error("notice table yielded no rows")
      return notices
    } catch (error) {
      failures.push(`${host}: ${error.message}`)
    }
  }
  throw new Error(failures.join("; "))
}

function parseJson(value) {
  if (typeof value !== "string") return value
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

function parseCachedNotices(value) {
  const list = parseJson(value)
  return Array.isArray(list)
    ? list.map(parseJson).filter((item) => typeof item?.title === "string" && item.title.trim())
    : []
}

function appwriteHeaders(env, apiKey = env.APPWRITE_API_KEY) {
  const headers = {
    "X-Appwrite-Project": env.APPWRITE_PROJECT_ID,
    "Content-Type": "application/json",
  }
  if (apiKey) headers["X-Appwrite-Key"] = apiKey
  return headers
}

function documentsUrl(env) {
  const endpoint = env.APPWRITE_ENDPOINT.replace(/\/+$/, "")
  const collection = env.NOTICES_COLLECTION_ID || "university_notices"
  return `${endpoint}/databases/${env.DATABASE_ID}/collections/${collection}/documents`
}

async function readCache(env, universityId) {
  const params = new URLSearchParams()
  for (const query of [
    { method: "equal", attribute: "universityId", values: [universityId] },
    { method: "orderDesc", attribute: "$updatedAt" },
    { method: "limit", values: [1] },
  ]) {
    params.append("queries[]", JSON.stringify(query))
  }
  const url = `${documentsUrl(env)}?${params}`
  const signal = AbortSignal.timeout(APPWRITE_READ_TIMEOUT_MS)
  let response = await fetch(url, { headers: appwriteHeaders(env), signal })
  if (env.APPWRITE_API_KEY && [401, 403].includes(response.status)) {
    console.warn("Appwrite rejected notices cache credentials, retrying public read:", response.status)
    response = await fetch(url, { headers: appwriteHeaders(env, null), signal })
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const list = await response.json()
  return list.documents?.[0] ?? null
}

async function writeCache(env, universityId, cached, payload) {
  const baseUrl = documentsUrl(env)
  const data = {
    universitySlug: "jcboseust.ac.in",
    notices: payload.notices.map((notice) => JSON.stringify(notice)),
    lastFetched: payload.lastFetched,
  }
  const url = cached ? `${baseUrl}/${encodeURIComponent(cached.$id)}` : baseUrl
  const body = cached ? { data } : { documentId: universityId, data: { universityId, ...data } }
  const response = await fetch(url, {
    method: cached ? "PATCH" : "POST",
    headers: appwriteHeaders(env),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5_000),
  })
  // Concurrent cold refreshes use one document ID. The first successful create wins.
  if (!response.ok && (cached || response.status !== 409)) {
    const error = await response.json().catch(() => null)
    throw new Error(error?.message || `HTTP ${response.status}`)
  }
}

function corsHeaders(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  }
}

function jsonResponse(data, status, env) {
  return Response.json(data, {
    status,
    headers: { ...corsHeaders(env), "Cache-Control": "no-store" },
  })
}

export default {
  async fetch(request, env, context) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(env) })
    }
    if (request.method !== "POST") {
      return jsonResponse({ error: "POST only" }, 405, env)
    }

    let body
    try {
      body = await request.json()
    } catch {
      return jsonResponse({ error: "Invalid JSON" }, 400, env)
    }
    const { universityId, noticesUrl } = body ?? {}
    if (typeof universityId !== "string" || typeof noticesUrl !== "string") {
      return jsonResponse({ error: "universityId and noticesUrl required" }, 400, env)
    }
    if (universityId !== env.JC_BOSE_UNIVERSITY_ID || !sourceMatches(noticesUrl)) {
      return jsonResponse({ error: "Unsupported university notices source" }, 400, env)
    }

    const cached = await readCache(env, universityId).catch((error) => {
      console.warn("Appwrite notices cache read failed:", error.message)
      return undefined
    })
    const cachedPayload = {
      notices: parseCachedNotices(cached?.notices),
      lastFetched: cached?.lastFetched ?? null,
      fromCache: true,
    }
    const configuredTtl = Number.parseFloat(env.CACHE_TTL_HOURS)
    const ttlMs = (configuredTtl >= 0 ? configuredTtl : DEFAULT_CACHE_TTL_HOURS) * 3_600_000
    const cacheAge = Date.now() - Date.parse(cachedPayload.lastFetched)
    if (cachedPayload.notices.length && cacheAge >= 0 && cacheAge < ttlMs) {
      return jsonResponse(cachedPayload, 200, env)
    }

    let notices
    try {
      notices = await fetchOfficialNotices()
    } catch (error) {
      console.warn("University notices refresh failed:", error.message)
      return cachedPayload.notices.length
        ? jsonResponse({ ...cachedPayload, stale: true }, 200, env)
        : jsonResponse({ error: "University notices are temporarily unavailable" }, 502, env)
    }

    const payload = { notices, lastFetched: new Date().toISOString(), fromCache: false }
    if (env.APPWRITE_API_KEY && cached !== undefined) {
      context.waitUntil(writeCache(env, universityId, cached, payload).catch((error) => {
        console.error("Appwrite notices cache write failed:", error.message)
      }))
    }
    return jsonResponse(payload, 200, env)
  },
}
