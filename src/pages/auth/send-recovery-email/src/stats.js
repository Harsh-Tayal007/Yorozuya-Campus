/* global process */
import { randomUUID } from "node:crypto"

// The reset flow also returns success for unknown addresses. Count only mail
// accepted by the relay or Resend. No address, token or user ID leaves here.
export async function recordAcceptedEmail() {
  try {
    const base = process.env.STATS_WORKER_URL ||
      (/^https:\/\/(www\.)?unizuya\.in\/?$/.test(process.env.APP_URL)
        ? "https://unizuya-stats.harshtayal710.workers.dev" : null)
    if (!base) return
    const body = JSON.stringify([{ id: randomUUID(), type: "resend", timestamp: Date.now() }])
    for (let i = 0; i < 2; i++) {
      const response = await fetch(base.replace(/\/+$/, "") + "/track/batch", {
        method: "POST", headers: { "Content-Type": "application/json" }, body,
        signal: AbortSignal.timeout(1500),
      }).catch(() => null)
      if (response?.ok) return
    }
  } catch { /* Analytics failures must not cause email retries. */ }
}
