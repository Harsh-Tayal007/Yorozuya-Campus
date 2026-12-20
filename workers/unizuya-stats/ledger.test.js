import test from "node:test"
import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { Ledger, parseEvents, utcDay } from "./ledger.js"
import { archiveDay, readHistory } from "./history.js"
import { liveQuotas } from "./quotas.js"

const now = Date.parse("2026-12-19T00:02:00Z")
const view = { id: "view", type: "view", timestamp: now }

function fixture(t) {
  const db = new DatabaseSync(":memory:")
  t.after(() => db.close())
  return new Ledger({
    sql: { exec: (sql, ...params) => ({ toArray: () => db.prepare(sql).all(...params) }) },
    transactionSync(fn) {
      db.exec("BEGIN")
      try { fn(); db.exec("COMMIT") } catch (error) { db.exec("ROLLBACK"); throw error }
    },
  }, now)
}

test("view, login, account switch, signup, mail and AI events replay exactly once", t => {
  const ledger = fixture(t)
  const events = parseEvents([
    view, { ...view, id: "second" },
    { ...view, id: "login", type: "active", userId: "user-1" },
    { ...view, id: "switch", type: "active", userId: "user-2" },
    { ...view, id: "signup", type: "signup" }, { ...view, id: "mail", type: "resend" },
    { ...view, id: "scan", userId: "user-1", type: "gemini", tool: "cgpa", tokens: 250 },
  ], now)
  ledger.ingest(events)
  ledger.ingest(events)
  const s = ledger.snapshot(now)
  assert.equal(s.page_views, 2)
  assert.equal(s.active_users, 2)
  assert.equal(s.new_signups, 1)
  assert.equal(s.resend_emails_sent, 1)
  assert.equal(s.gemini_tokens_total, 250)
  assert.equal(s.top_token_users[0].scans, 1)
  assert.equal(s.top_token_users[0].cgpa, 250)
})

test("distinct accounts use 7 and 30 calendar days including today", t => {
  const ledger = fixture(t)
  for (let i = 0; i <= 30; i++) {
    const date = utcDay(now, -i)
    ledger.ingest([{ id: "daily" + i, date, type: "active", userId: "regular" }])
  }
  assert.equal(ledger.snapshot(now).wau, 1)
  assert.equal(ledger.snapshot(now).mau, 1)
  for (const age of [6, 7, 29, 30]) {
    ledger.ingest([{ id: "id" + age, date: utcDay(now, -age), type: "active", userId: "once" + age }])
  }
  assert.equal(ledger.snapshot(now).wau, 2)
  assert.equal(ledger.snapshot(now).mau, 4)
  assert.equal(ledger.history(now).length, 29)
})

test("delayed midnight events retain their date and re-open an archived day", t => {
  const ledger = fixture(t)
  const yesterday = utcDay(now, -1)
  const ts = now - 180000
  ledger.ingest(parseEvents([{ ...view, timestamp: ts, type: "resend" }], now))
  const [row] = ledger.pending(now)
  assert.equal(row.date, yesterday)
  assert.equal(row.resend_emails_sent, 1)
  ledger.confirm(yesterday, row.revision)
  assert.deepEqual(ledger.pending(now), [])
  ledger.ingest(parseEvents([{ ...view, id: "late", timestamp: ts }], now))
  ledger.confirm(yesterday, row.revision)
  assert.equal(ledger.pending(now)[0].page_views, 1)
  assert.equal(ledger.snapshot(now).page_views, 0)
  assert.deepEqual(ledger.pending(now, "2026-11-02"), [])
})

test("reject invalid events and keep old clients' activity compatible", () => {
  for (const bad of [null, [], [view, {}], [{ ...view, timestamp: 1 }],
    [{ ...view, type: "gemini", tool: "cgpa", tokens: -100 }], [{ ...view, type: "active" }]]) {
    assert.equal(parseEvents(bad, now), null)
  }
  assert.equal(parseEvents([{ type: "activity", userId: "x", timestamp: now }], now)[0].type, "view")
})

const env = { APPWRITE_ENDPOINT: "https://appwrite.invalid", APPWRITE_DB_ID: "db", APPWRITE_STATS_COLLECTION_ID: "stats" }

test("history excludes today and stale dates, preferring a late corrected total", async t => {
  const current = { date: "2026-12-18", page_views: 8 }
  t.mock.method(globalThis, "fetch", async () => Response.json({ documents: [
    { ...current, page_views: 2 }, { date: "2026-12-19" }, { date: "2026-11-19" },
  ] }))
  assert.deepEqual(await readHistory(env, [current], now), [current])
})

test("failed Appwrite reads, updates and creates fail visibly", async t => {
  const methods = []
  const mock = t.mock.method(globalThis, "fetch", async (_, options) => {
    methods.push(options.method)
    return new Response("", { status: 500 })
  })
  await assert.rejects(readHistory(env, [], now))
  await assert.rejects(archiveDay(env, { date: utcDay(now, -1) }))
  mock.mock.mockImplementationOnce(async () => new Response("", { status: 404 }))
  await assert.rejects(archiveDay(env, { date: utcDay(now, -1) }))
  assert.deepEqual(methods, [undefined, "PATCH", "POST"])
})

test("Cloudflare live zero survives a separate KV failure and email usage reads multiple pages", async t => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url instanceof URL) {
      if (url.searchParams.has("after")) return Response.json({ data: [{ created_at: "2026-12-11T11:50:00Z" }] })
      return Response.json({ data: [{ id: "abc", created_at: "2026-12-19T00:01:00Z" }], has_more: true })
    }
    if (options.body.includes("kvOperations")) return Response.json({ errors: [{}] })
    return Response.json({ data: { viewer: { accounts: [{ today: [], month: [{ sum: { requests: 24 } }] }] } } })
  })
  const q = await liveQuotas({ CF_API_TOKEN: "sample", CF_ACCOUNT_ID: "test", RESEND_API_KEY: "sample" }, now)
  assert.deepEqual(q.cloudflare, { live: true, kv: null, today: 0, monthly: 24 })
  assert.deepEqual(q.resend, { live: true, monthly: 2, daily: 1 })
})

test("account deletion removes identifying scan rows and preserves totals on retry", t => {
  const ledger = fixture(t)
  ledger.ingest(parseEvents([{...view,id:"fixture-scan",type:"gemini",userId:"fixture",tool:"cgpa",tokens:30}],now))
  const before = ledger.snapshot(now)
  ledger.forgetAccount("fixture")
  ledger.forgetAccount("fixture")
  const after = ledger.snapshot(now)
  assert.equal(after.active_users,before.active_users)
  assert.equal(after.gemini_tokens_total,before.gemini_tokens_total)
  assert.equal(after.top_token_users.length,0)
  assert.equal(ledger.run("SELECT * FROM users WHERE userId=?", "fixture").length,0)
})
