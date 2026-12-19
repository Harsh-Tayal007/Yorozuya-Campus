import { publicDay, utcDay } from "./ledger.js"

function appwrite(env) {
  const { APPWRITE_ENDPOINT, APPWRITE_DB_ID, APPWRITE_STATS_COLLECTION_ID, APPWRITE_PROJECT_ID, APPWRITE_API_KEY } = env
  const url = APPWRITE_ENDPOINT + "/databases/" + APPWRITE_DB_ID + "/collections/" + APPWRITE_STATS_COLLECTION_ID + "/documents"
  const headers = { "X-Appwrite-Project": APPWRITE_PROJECT_ID, "X-Appwrite-Key": APPWRITE_API_KEY, "Content-Type": "application/json" }
  return { url, headers }
}

export async function readHistory(env, recent, now) {
  const { url, headers } = appwrite(env)
  const params = new URLSearchParams({
    "queries[0]": JSON.stringify({ method: "orderDesc", column: "date" }),
    "queries[1]": JSON.stringify({ method: "limit", values: [30] }),
  })
  const response = await fetch(url + "?" + params, { headers })
  if (!response.ok) throw new Error("History read failed")
  const data = await response.json()
  if (!Array.isArray(data.documents)) throw new Error("Invalid history")
  // Live records win, even if an archive with that date already exists.
  const byDay = new Map()
  const start = utcDay(now, -29)
  const today = utcDay(now)
  for (const row of [...data.documents, ...recent]) {
    if (row.date >= start && row.date < today) byDay.set(row.date, row)
  }
  return [...byDay.values()].sort((a, b) => b.date.localeCompare(a.date))
}

export async function archiveDay(env, row) {
  const { url, headers } = appwrite(env)
  const documentId = "stats-" + row.date
  const data = publicDay(row)
  const update = () => fetch(url + "/" + documentId, {
    method: "PATCH", headers, body: JSON.stringify({ data }),
  })
  let response = await update()
  if (response.status === 404) {
    response = await fetch(url, {
      method: "POST", headers, body: JSON.stringify({ documentId, data }),
    })
    if (response.status === 409) response = await update()
  }
  if (!response.ok) throw new Error("Daily archive failed")
}
