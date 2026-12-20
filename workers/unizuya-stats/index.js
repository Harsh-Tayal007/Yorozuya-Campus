import { DurableObject } from "cloudflare:workers"
import { Ledger, parseEvents, utcDay } from "./ledger.js"
import { archiveDay, readHistory } from "./history.js"
import { liveQuotas, scanRoute } from "./quotas.js"

export class StatsCounter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.ledger = new Ledger(ctx.storage)
    this.archiveQueue = Promise.resolve()
  }

  ingest(events) { this.ledger.ingest(events) }
  forgetAccount(userId) { this.ledger.forgetAccount(userId) }
  snapshot(now) { return this.ledger.snapshot(now) }
  history(now) { return this.ledger.history(now) }

  // Serialize manual and scheduled archives without blocking incoming visits.
  async archive(now, date) {
    const job = this.archiveQueue.then(async () => {
      const rows = this.ledger.pending(now, date)
      for (const row of rows) {
        await archiveDay(this.env, row)
        this.ledger.confirm(row.date, row.revision)
      }
      return rows.length
    })
    this.archiveQueue = job.catch(() => {})
    return job
  }
}

function counter(env) {
  return env.STATS_COUNTER.getByName("platform")
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const { method } = request
    const headers = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Cache-Control": "no-store",
    }
    const reply = (data, status = 200) => Response.json(data, { headers, status })
    if (method === "OPTIONS") return new Response(null, { status: 204, headers })
    const now = Date.now()
    try {
      if (method === "POST" && url.pathname === "/track/batch") {
        if (Number(request.headers.get("Content-Length")) > 65536) return reply({ error: "Batch too large" }, 413)
        const events = parseEvents(await request.json().catch(() => null), now)
        if (!events) return reply({ error: "Invalid stats batch" }, 400)
        await counter(env).ingest(events)
        return reply({ ok: true })
      }
      if (method === "GET" && url.pathname === "/stats/today") {
        return reply(await counter(env).snapshot(now))
      }
      if (method === "GET" && url.pathname === "/stats") {
        const recent = await counter(env).history(now)
        return reply({ documents: await readHistory(env, recent, now) })
      }
      if (url.pathname.startsWith("/admin/")) {
        if (!env.FLUSH_SECRET || request.headers.get("Authorization") !== "Bearer " + env.FLUSH_SECRET) {
          return reply({ error: "Unauthorized" }, 401)
        }
        if (method === "GET" && url.pathname === "/admin/live-quotas") return reply(await liveQuotas(env, now))
        if (method === "POST" && url.pathname === "/admin/flush") {
          const body = await request.json().catch(() => null)
          const date = body?.date ?? utcDay(now, -1)
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date >= utcDay(now)) return reply({ error: "Invalid date" }, 400)
          const written = await counter(env).archive(now, date)
          return written ? reply({ ok: true }) : reply({ error: "No local totals for this day" }, 422)
        }
      }
      return await scanRoute(request, env, url, reply, now)
    } catch {
      return reply({ error: "Stats service unavailable" }, 503)
    }
  },

  async scheduled(event, env) {
    await counter(env).archive(event.scheduledTime)
  },
}
