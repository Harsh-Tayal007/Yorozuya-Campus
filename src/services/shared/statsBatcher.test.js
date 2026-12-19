import test from "node:test"
import assert from "node:assert/strict"
import { StatsBatcher } from "./statsBatcher.js"
import { summarizeStats, usageOrNull } from "../admin/statsSummary.js"
import { recordAcceptedEmail } from "../../pages/auth/send-recovery-email/src/stats.js"

function setup(t) {
  const data = new Map()
  t.mock.timers.enable({ apis: ["setTimeout"] })
  globalThis.window = new EventTarget()
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: "visible" })
  globalThis.sessionStorage = {
    setItem: (k, v) => data.set(k, v), getItem: k => data.get(k), removeItem: k => data.delete(k),
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
    delete globalThis.sessionStorage
  })
  return new StatsBatcher("https://stats.invalid/track/batch")
}

test("guest navigation, sign-in and account changes survive HTTP error and a reload", async t => {
  const batcher = setup(t)
  const attempts = []
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.credentials, "omit")
    assert.equal(opts.keepalive, true)
    attempts.push(JSON.parse(opts.body))
    return attempts.length === 1 ? new Response("", { status: 503 }) : Response.json({ ok: true })
  })
  batcher.push({ type: "view" })
  batcher.push({ type: "active", userId: "a" })
  batcher.push({ type: "active", userId: "b" })
  batcher.push({ type: "view" })
  await batcher.flush()
  const restored = new StatsBatcher(batcher.url)
  await restored.flush()
  assert.deepEqual(attempts[0], attempts[1])
  assert.equal(new Set(attempts[0].map(e => e.id)).size, 4)
  assert.equal(new StatsBatcher(batcher.url).queue.length, 0)
})

test("same-flight flush does not lose new events or acknowledge an invalid response", async t => {
  const batcher = setup(t)
  let resolve
  const mock = t.mock.method(globalThis, "fetch", () => new Promise(r => { resolve = r }))
  batcher.push({ type: "view" })
  const pending = batcher.flush()
  batcher.push({ type: "signup" })
  window.dispatchEvent(new Event("pagehide"))
  assert.equal(mock.mock.callCount(), 1)
  resolve(Response.json({ ok: true }))
  await pending
  assert.deepEqual(batcher.queue.map(e => e.type), ["signup"])
  mock.mock.mockImplementation(async () => Response.json({ error: "Failed" }))
  await batcher.flush()
  assert.equal(batcher.queue.length, 1)
})

test("blocked storage still permits in-memory tracking and hidden flush", async t => {
  const batcher = setup(t)
  sessionStorage.setItem = () => { throw new Error("disabled") }
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }))
  assert.equal(batcher.push({ type: "view" }), true)
  document.visibilityState = "hidden"
  document.dispatchEvent(new Event("visibilitychange"))
  await batcher.inFlight
  assert.equal(batcher.queue.length, 0)
})

test("a rejected entry does not stall valid events queued behind it", async t => {
  const batcher = setup(t)
  const accepted = []
  t.mock.method(globalThis, "fetch", async (_, request) => {
    const events = JSON.parse(request.body)
    if (events.some(e => e.type === "invalid")) return new Response("", { status: 400 })
    accepted.push(...events)
    return Response.json({ ok: true })
  })
  batcher.push({ type: "invalid" })
  batcher.push({ type: "view" })
  for (let i = 0; i < 3; i++) await batcher.flush()
  assert.equal(batcher.queue.length, 0)
  assert.deepEqual(accepted.map(e => e.type), ["view"])
})

test("legacy all-zero rows stay unknown while verified zero days are retained", () => {
  const snapshot = { date: "2026-12-19", tracking_since: "2026-12-18" }
  const summary = summarizeStats(snapshot, [
    { date: "2026-12-17", page_views: 0 }, { date: "2026-12-18", page_views: 0 },
  ])
  assert.equal(summary.days, 2)
  assert.equal(summary.rows.at(-3).page_views, undefined)
  assert.equal(summary.rows.at(-2).page_views, 0)
})

test("summary uses calendar boundaries, prefers today, and preserves missing data and live zero", () => {
  const row = (date, count) => ({ date, gemini_tokens_total: count, resend_emails_sent: count })
  const today = { ...row("2026-03-01", 3), active_users: 1, mau: 1, wau: 1 }
  const summary = summarizeStats(today, [
    row("2026-03-01", 99), row("2026-02-28", 2), row("2026-01-31", 8), row("2026-01-30", 100),
  ])
  assert.equal(summary.days, 3)
  assert.equal(summary.tokens, 13)
  assert.equal(summary.emails, 13)
  assert.equal(summary.rows.length, 15)
  assert.equal(summary.rows[0].gemini_tokens_total, undefined)
  assert.equal(summary.mau, 1)
  assert.equal(summary.wau, 1)
  assert.equal(summarizeStats(row("2026-02-28", 1), []).mau, null)
  assert.equal(usageOrNull({ live: true, today: 0 }, "today"), 0)
  assert.equal(usageOrNull({ live: false, today: 10 }, "today"), null)
})

test("email tracking sends no personal details and reuses the same ID on failure", async t => {
  const env = globalThis.process.env
  const before = env.STATS_WORKER_URL
  env.STATS_WORKER_URL = "https://stats.invalid"
  t.after(() => {
    if (before == null) delete env.STATS_WORKER_URL
    else env.STATS_WORKER_URL = before
  })
  const sends = []
  t.mock.method(globalThis, "fetch", async (_, options) => {
    sends.push(JSON.parse(options.body))
    throw new Error("Offline")
  })
  await recordAcceptedEmail()
  assert.equal(sends.length, 2)
  assert.deepEqual(sends[0], sends[1])
  assert.deepEqual(Object.keys(sends[0][0]).sort(), ["id", "timestamp", "type"])
})
