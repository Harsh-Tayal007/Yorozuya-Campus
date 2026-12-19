const override = import.meta.env?.VITE_STATS_WORKER_URL?.replace(/\/+$/, "")
export const STATS_WORKER = override || "https://unizuya-stats.harshtayal710.workers.dev"

// Preview, development and test traffic must not pollute the production counters.
const production = typeof window !== "undefined" && ["unizuya.in", "www.unizuya.in"].includes(window.location.hostname)
export const TRACKING_URL = (override || production) ? STATS_WORKER + "/track/batch" : null
