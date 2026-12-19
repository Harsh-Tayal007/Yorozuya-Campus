import { TRACKING_URL } from "./statsEndpoint.js"

const QUEUE_KEY = "uz_stats_pending_v2"
const MAX_AGE = 24 * 60 * 60 * 1000
const BATCH_SIZE = 32

// A page hide can happen while a request is still in flight. Keep the same IDs
// through retries and reloads so an acknowledgement lost on unload is harmless.
export class StatsBatcher {
  constructor(url) {
    this.url = url
    this.queue = []
    this.timer = null
    this.inFlight = null
    this.backoff = 2000
    this.batchSize = BATCH_SIZE
    if (!url || typeof window === "undefined") return

    try {
      const saved = JSON.parse(sessionStorage.getItem(QUEUE_KEY))
      if (Array.isArray(saved)) this.queue = saved.filter(e => e?.id && e.timestamp > Date.now() - MAX_AGE).slice(-256)
    } catch { /* Private browsing can disable storage. */ }
    if (this.queue.length) this.schedule(0)
    const flush = () => this.flush()
    window.addEventListener("pagehide", flush)
    window.addEventListener("online", flush)
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush()
    })
  }

  save() {
    try {
      if (this.queue.length) sessionStorage.setItem(QUEUE_KEY, JSON.stringify(this.queue))
      else sessionStorage.removeItem(QUEUE_KEY)
    } catch { /* In-memory queue still works. */ }
  }

  schedule(delay) {
    if (this.timer !== null || this.inFlight || !this.queue.length) return
    this.timer = setTimeout(() => this.flush(), delay)
  }

  push(event) {
    if (!this.url) return false
    try {
      const entry = { ...event, id: crypto.randomUUID(), timestamp: Date.now() }
      if (this.queue.length >= 256) this.queue.shift()
      this.queue.push(entry)
      this.save()
      if (this.queue.length >= BATCH_SIZE || document.visibilityState === "hidden") this.flush()
      else this.schedule(3000)
      return true
    } catch { return false } // Analytics must never break login, signup or an AI scan.
  }

  flush() {
    if (this.inFlight) return this.inFlight
    clearTimeout(this.timer)
    this.timer = null
    this.queue = this.queue.filter(e => e.timestamp > Date.now() - MAX_AGE)
    const batch = this.queue.slice(0, this.batchSize)
    if (!batch.length) return
    this.inFlight = this.send(batch).finally(() => {
      this.inFlight = null
      this.schedule(this.backoff)
    })
    return this.inFlight
  }

  async send(batch) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10000)
    try {
      const response = await fetch(this.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        body: JSON.stringify(batch),
        keepalive: true,
        signal: controller.signal,
      })
      if (response.status === 400 || response.status === 413) {
        // Isolate permanently malformed entries so one cannot block a whole tab.
        if (batch.length > 1) {
          this.batchSize = Math.ceil(batch.length / 2)
          this.backoff = 0
          return
        }
      } else if (!response.ok || (await response.json()).ok !== true) {
        throw new Error("Unconfirmed batch")
      }
      const sent = new Set(batch.map(e => e.id))
      this.queue = this.queue.filter(e => !sent.has(e.id))
      this.save()
      this.batchSize = BATCH_SIZE
      this.backoff = 0
    } catch {
      this.backoff = Math.min(60000, Math.max(2000, this.backoff * 2))
    } finally {
      clearTimeout(timeout)
    }
  }
}

export const statsBatcher = new StatsBatcher(TRACKING_URL)
