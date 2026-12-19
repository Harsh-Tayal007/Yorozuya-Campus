import { useState, useEffect, useCallback, useRef } from "react"
import { toast } from "sonner"
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis,
  CartesianGrid, Tooltip, ResponsiveContainer, Legend, Cell,
} from "recharts"
import {
  Users, Eye, UserPlus, Sparkles, Mail, RefreshCw,
  TrendingUp, Loader2, Info, ChevronDown, ChevronUp,
  DatabaseZap, CheckCircle2, AlertCircle, Zap
} from "lucide-react"
import { databases } from "@/lib/appwrite"
import { Query } from "appwrite"
import { getAppwriteUsage, getCloudflareUsage } from "@/services/shared/storageAdapter"
import { getStorageConfig, setStorageConfig } from "@/services/shared/storageConfigService"
import { formatFileSize } from "@/utils/formatFileSize"
import {
  fetchCloudflareWorker,
  isWorkerUnavailableError,
  readJsonSafe,
} from "@/services/shared/cloudflareWorkerClient"

import { STATS_WORKER as WORKER } from "@/services/shared/statsEndpoint"
import { statsBatcher } from "@/services/shared/statsBatcher"
import { summarizeStats, usageOrNull } from "@/services/admin/statsSummary"

// ── Helpers ───────────────────────────────────────────────────────────────────
const fmt = (n) => Number.isFinite(n) ? n.toLocaleString() : "—"
const shortDate = (d) => {
  if (!d) return ""
  const [, m, day] = d.split("-")
  return `${day}/${m}`
}

// Returns yesterday's date string "YYYY-MM-DD" (mirrors worker logic)
function yesterdayStr() {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().split("T")[0]
}

// ── Stat card ─────────────────────────────────────────────────────────────────
function StatCard({ icon: Icon, label, value, sub, accent = "#3b82f6", loading }) {
  return (
    <div className="rounded-xl border border-border bg-card px-4 py-4 flex items-center gap-3 min-w-0">
      <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
        style={{ background: `${accent}18`, color: accent }}>
        <Icon size={17} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-semibold uppercase tracking-widest
                      text-muted-foreground truncate mb-0.5">{label}</p>
        {loading ? (
          <div className="h-7 w-16 rounded-md bg-muted animate-pulse" />
        ) : (
          <p className="text-2xl font-bold text-foreground tabular-nums leading-none">
            {value ?? "-"}
          </p>
        )}
        {sub && !loading && (
          <p className="text-[11px] text-muted-foreground mt-0.5 truncate">{sub}</p>
        )}
      </div>
    </div>
  )
}

// ── Custom tooltip ────────────────────────────────────────────────────────────
function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-xl border border-border bg-background/95 shadow-xl
                    backdrop-blur-sm px-3 py-2.5 text-xs pointer-events-none">
      <p className="font-semibold text-foreground mb-2 pb-1.5 border-b border-border">{label}</p>
      {payload.map(p => (
        <div key={p.dataKey} className="flex items-center gap-2 mb-1 last:mb-0">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: p.color }} />
          <span className="text-muted-foreground">{p.name}:</span>
          <span className="font-semibold text-foreground ml-auto pl-3">{fmt(p.value)}</span>
        </div>
      ))}
    </div>
  )
}

// ── Scrollable chart wrapper ──────────────────────────────────────────────────
function ScrollChart({ data, minWidth = 600, height = 240, children }) {
  const scrollRef = useRef(null)
  const [isDragging, setIsDragging] = useState(false)
  const [startX, setStartX] = useState(0)
  const [scrollLeft, setScrollLeft] = useState(0)

  const onMouseDown = (e) => {
    setIsDragging(true)
    setStartX(e.pageX - scrollRef.current.offsetLeft)
    setScrollLeft(scrollRef.current.scrollLeft)
  }
  const onMouseMove = (e) => {
    if (!isDragging) return
    e.preventDefault()
    const x = e.pageX - scrollRef.current.offsetLeft
    const walk = (x - startX) * 1.2
    scrollRef.current.scrollLeft = scrollLeft - walk
  }
  const onMouseUp = () => setIsDragging(false)

  const actualWidth = Math.max(minWidth, data.length * 52)

  return (
    <div
      ref={scrollRef}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseUp}
      className="overflow-x-auto scrollbar-thin scrollbar-thumb-border
                 scrollbar-track-transparent cursor-grab active:cursor-grabbing
                 -mx-1 px-1"
      style={{ WebkitOverflowScrolling: "touch" }}
    >
      <div style={{ width: actualWidth, height }}>
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
      {data.length > 7 && (
        <p className="text-[10px] text-muted-foreground/50 text-center mt-2 sm:hidden">
          ← scroll to see more →
        </p>
      )}
    </div>
  )
}

// ── Progress bar ──────────────────────────────────────────────────────────────
function QuotaBar({ label, used, limit, color, note }) {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) {
    return <div className="flex justify-between gap-2 text-xs text-muted-foreground">
      <span>{label}</span><span>Unavailable</span>
    </div>
  }
  const pct = Math.min((used / limit) * 100, 100)
  const danger = pct > 80
  const warn = pct > 60
  const barColor = danger ? "#ef4444" : warn ? "#f59e0b" : color
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5 gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-medium text-foreground">{label}</span>
          {note && (
            <span className="text-[10px] text-muted-foreground/60">{note}</span>
          )}
        </div>
        <span className={`text-xs tabular-nums font-semibold
                          ${danger ? "text-red-500" : warn ? "text-amber-500" : "text-muted-foreground"}`}>
          {fmt(used)} / {fmt(limit)}
          <span className="ml-1 font-normal text-[10px] opacity-70">({pct.toFixed(1)}%)</span>
        </span>
      </div>
      <div className="h-2 rounded-full bg-muted overflow-hidden">
        <div className="h-full rounded-full transition-all duration-700"
          style={{ width: `${pct}%`, background: barColor }} />
      </div>
    </div>
  )
}

// ── Section wrapper ───────────────────────────────────────────────────────────
function Section({ title, hint, children }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70">
          {title}
        </p>
        {hint && (
          <span className="group relative cursor-help">
            <Info size={11} className="text-muted-foreground/40 hover:text-muted-foreground transition-colors" />
            <span className="absolute left-5 top-0 z-10 hidden group-hover:block
                             w-56 text-[11px] leading-snug bg-background border border-border
                             rounded-lg shadow-xl px-2.5 py-2 text-muted-foreground">
              {hint}
            </span>
          </span>
        )}
      </div>
      {children}
    </div>
  )
}

function GlassCard({ children, className = "" }) {
  return (
    <div className={`rounded-2xl border border-border/60 bg-card/60 backdrop-blur-sm p-5 ${className}`}>
      {children}
    </div>
  )
}

// ── Empty state ───────────────────────────────────────────────────────────────
function EmptyChart({ message }) {
  return (
    <div className="flex flex-col items-center justify-center h-40 rounded-xl
                    border border-dashed border-border gap-2">
      <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center">
        <TrendingUp size={15} className="text-muted-foreground/40" />
      </div>
      <p className="text-xs text-muted-foreground text-center max-w-xs px-4">{message}</p>
    </div>
  )
}

// ── Manual Flush Button ───────────────────────────────────────────────────────
// Flushes a specific date's aggregates to Appwrite.
// flushSecret comes from VITE_FLUSH_SECRET env var.
function FlushButton({ onFlushed }) {
  const [state, setState] = useState("idle") // idle | loading | success | error
  const [flushDate, setFlushDate] = useState(yesterdayStr)
  const [open, setOpen] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")
  const secret = import.meta.env.VITE_FLUSH_SECRET

  const handleFlush = async () => {
    setState("loading")
    setErrorMsg("")
    try {
      const res = await fetchCloudflareWorker(`${WORKER}/admin/flush`, {
        timeoutMs: 10_000,
        workerName: "Stats worker",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${secret}`,
        },
        body: JSON.stringify({ date: flushDate }),
      })
      if (res.status === 401) throw new Error("Unauthorized - check VITE_FLUSH_SECRET")
      if (!res.ok) throw new Error(`Worker returned ${res.status}`)
      setState("success")
      setOpen(false)
      onFlushed?.()
      setTimeout(() => setState("idle"), 3000)
    } catch (e) {
      setState("error")
      setErrorMsg(
        isWorkerUnavailableError(e)
          ? "Stats worker is unavailable right now. Please retry shortly."
          : e.message,
      )
      setTimeout(() => setState("idle"), 4000)
    }
  }

  // ── Trigger button ──
  const triggerBtn = (
    <button
      onClick={() => setOpen(v => !v)}
      disabled={state === "loading"}
      className={`flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-lg
                  border transition-colors disabled:opacity-50
                  ${state === "success"
          ? "border-emerald-500/40 text-emerald-500 bg-emerald-500/5"
          : state === "error"
            ? "border-red-500/40 text-red-500 bg-red-500/5"
            : "border-border hover:bg-muted text-foreground"}`}
    >
      {state === "loading" ? (
        <Loader2 size={13} className="animate-spin" />
      ) : state === "success" ? (
        <CheckCircle2 size={13} />
      ) : state === "error" ? (
        <AlertCircle size={13} />
      ) : (
        <DatabaseZap size={13} />
      )}
      {state === "success" ? "Flushed!" : state === "error" ? "Failed" : "Flush to DB"}
    </button>
  )

  return (
    <div className="relative">
      {triggerBtn}

      {/* ── Dropdown panel ── */}
      {open && (
        <>
          {/* Backdrop */}
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />

          <div className="absolute right-0 top-full mt-2 z-20 w-72
                          rounded-xl border border-border bg-background shadow-xl p-4 space-y-3">
            <div>
              <p className="text-xs font-semibold text-foreground">Manual flush to Appwrite</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Writes the daily totals for the selected date into the Appwrite daily_stats collection.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-muted-foreground">Date to flush</label>
              <input
                type="date"
                value={flushDate}
                max={yesterdayStr()}
                onChange={e => setFlushDate(e.target.value)}
                className="w-full text-xs rounded-lg border border-border bg-muted/40
                           px-3 py-2 text-foreground focus:outline-none focus:ring-1
                           focus:ring-primary"
              />
              <p className="text-[10px] text-muted-foreground/50">
                Only completed UTC days kept by the counter can be archived.
              </p>
            </div>

            {errorMsg && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-red-500/10
                              border border-red-500/20 text-[11px] text-red-500">
                <AlertCircle size={12} className="mt-0.5 shrink-0" />
                {errorMsg}
              </div>
            )}

            {!secret && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10
                              border border-amber-500/20 text-[11px] text-amber-600">
                <AlertCircle size={12} className="mt-0.5 shrink-0" />
                <span>
                  <strong>VITE_FLUSH_SECRET</strong> is not set. Add it to your <code>.env</code> file and redeploy.
                </span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                onClick={() => setOpen(false)}
                className="text-xs px-3 py-1.5 rounded-lg border border-border
                           hover:bg-muted transition-colors text-muted-foreground">
                Cancel
              </button>
              <button
                onClick={handleFlush}
                disabled={state === "loading" || !secret || !flushDate}
                className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5
                           rounded-lg bg-primary text-primary-foreground
                           hover:bg-primary/90 transition-colors disabled:opacity-50">
                {state === "loading"
                  ? <><Loader2 size={12} className="animate-spin" /> Flushing…</>
                  : <><DatabaseZap size={12} /> Flush {flushDate}</>}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// ── Fetch all live quotas via the Cloudflare Stats Worker (Proxy) ───────────
async function fetchLiveQuotas() {
  const SECRET = import.meta.env.VITE_FLUSH_SECRET
  if (!SECRET) return null
  try {
    const res = await fetchCloudflareWorker(`${WORKER}/admin/live-quotas`, {
      timeoutMs: 20000,
      headers: { Authorization: `Bearer ${SECRET}` },
    })
    if (!res.ok) throw new Error(`Worker Quotas ${res.status}`)
    return await res.json()
  } catch (e) {
    console.error("Failed to fetch live quotas via worker:", e)
    return null
  }
}

// ══════════════════════════════════════════════════════════════════════════════
export default function AdminStats() {
  const latestLoad = useRef(0)
  const [today, setToday] = useState(null)
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [lastSync, setLastSync] = useState(null)
  const [selected, setSelected] = useState(null)

  const [limits, setLimits] = useState({ cgpa: 10, timetable: 1 })
  const [limitsLoading, setLimitsLoading] = useState(true)
  const [limitsSaving, setLimitsSaving] = useState(false)
  const [limitsSaved, setLimitsSaved] = useState(false)

  const [usersExpanded, setUsersExpanded] = useState(false)
  const [usernameMap, setUsernameMap] = useState({})

  // Storage Stats
  const [storageStats, setStorageStats] = useState({
    appwrite: { totalSize: 0, fileCount: 0 },
    cloudflare: { totalSize: 0, fileCount: 0 },
    activeProvider: "appwrite"
  })
  const [storageLoading, setStorageLoading] = useState(true)
  const [storageToggling, setStorageToggling] = useState(false)

  // External service quota stats — loaded in one batched Promise.all
  const [resendStats, setResendStats] = useState({ monthly: 0, daily: 0, monthlyLimit: 3000, dailyLimit: 100, live: false })
  // FIX: ImprovMX free plan allows 500 forwards/day, not 25.
  //      The worker already returns the correct live limit; this default is only
  //      shown for a brief moment before the live data arrives.
  const [improvMxStats, setImprovMxStats] = useState({ dailyLimit: 500, dailyUsed: 0, live: false })
  const [cfWorkerStats, setCfWorkerStats] = useState({ today: 0, monthly: 0, dailyLimit: 100_000, live: false, kv: null })
  const [appwriteExecs, setAppwriteExecs] = useState({ count: 0, limit: 750_000, live: false })
  const [quotasLoading, setQuotasLoading] = useState(true)

  const resolveUsernames = async (userIds) => {
    if (!userIds.length) return {}
    try {
      const res = await databases.listDocuments(
        import.meta.env.VITE_APPWRITE_DATABASE_ID,
        import.meta.env.VITE_APPWRITE_USERS_COLLECTION_ID,
        [Query.equal("userId", userIds)]
      )
      const map = {}
      for (const doc of res.documents) {
        map[doc.userId] = doc.username ?? doc.name ?? doc.userId.slice(0, 8)
      }
      return map
    } catch (e) {
      console.error("resolveUsernames failed:", e)
      return {}
    }
  }

  const load = useCallback(async () => {
    const id = ++latestLoad.current
    setLoading(true)
    setError(null)
    try {
      await statsBatcher.flush()
      const getStats = async path => {
        const response = await fetchCloudflareWorker(WORKER + path, {
          timeoutMs: 10_000, workerName: "Stats worker", cache: "no-store",
        })
        if (!response.ok) throw new Error("Stats unavailable")
        return response.json()
      }
      const [current, past] = await Promise.allSettled([getStats("/stats/today"), getStats("/stats")])
      if (id !== latestLoad.current) return
      const snapshot = current.value
      const docs = past.value?.documents
      if (!snapshot?.date || !Number.isFinite(snapshot.page_views)) throw new Error("Today's statistics are unavailable.")
      setToday(snapshot)
      setHistory(Array.isArray(docs) ? docs : [])
      if (!Array.isArray(docs)) setError("History is unavailable. Only today's totals are shown.")
      setLastSync(new Date())
      setSelected(null)
      const users = snapshot.top_token_users ?? []
      const names = await resolveUsernames(users.map(u => u.userId))
      if (id === latestLoad.current) setUsernameMap(names)
    } catch {
      if (id !== latestLoad.current) return
      setError("Could not refresh platform stats. Any visible totals are from the last successful update.")
    } finally {
      if (id === latestLoad.current) setLoading(false)
    }
  }, [])

  const loadLimits = useCallback(async () => {
    setLimitsLoading(true)
    try {
      const res = await fetchCloudflareWorker(`${WORKER}/ai-limits`, {
        timeoutMs: 8_000,
        workerName: "Stats worker",
      })
      if (res.ok) setLimits(await res.json())
    } catch { /* Keep the current limits when the service is offline. */ }
    finally { setLimitsLoading(false) }
  }, [])

  const loadStorageStats = useCallback(async () => {
    setStorageLoading(true)
    try {
      const [appwrite, cloudflare, config] = await Promise.all([
        getAppwriteUsage(),
        getCloudflareUsage(),
        getStorageConfig()
      ])
      setStorageStats({
        appwrite,
        cloudflare,
        activeProvider: config.activeStorage
      })
    } catch (e) {
      console.error("Failed to load storage stats:", e)
    } finally {
      setStorageLoading(false)
    }
  }, [])

  // Single batch fetch for all external API quotas via Worker Proxy
  const loadQuotas = useCallback(async () => {
    setQuotasLoading(true)
    try {
      const data = await fetchLiveQuotas()
      if (!data) {
        setCfWorkerStats(prev => ({ ...prev, live: false, kv: null }))
        setResendStats(prev => ({ ...prev, live: false }))
        setImprovMxStats(prev => ({ ...prev, live: false }))
        setAppwriteExecs(prev => ({ ...prev, live: false }))
      } else {
        if (data.resend) setResendStats(prev => ({ ...prev, ...data.resend }))
        if (data.cloudflare) setCfWorkerStats(prev => ({ ...prev, ...data.cloudflare }))
        if (data.improvmx) setImprovMxStats(prev => ({ ...prev, ...data.improvmx }))
        if (data.appwrite) setAppwriteExecs(prev => ({ ...prev, ...data.appwrite }))
      }
    } catch (e) {
      console.warn("Quotas load failed:", e)
    } finally {
      setQuotasLoading(false)
    }
  }, [])

  const handleToggleStorage = async (provider) => {
    if (provider === storageStats.activeProvider) return
    setStorageToggling(true)
    try {
      await setStorageConfig(provider)
      setStorageStats(prev => ({ ...prev, activeProvider: provider }))
      toast.success(`Storage provider switched to ${provider}`)
    } catch (e) {
      console.error(e)
      toast.error("Failed to switch storage provider")
    } finally {
      setStorageToggling(false)
    }
  }

  useEffect(() => { loadLimits() }, [loadLimits])
  useEffect(() => { loadStorageStats() }, [loadStorageStats])
  useEffect(() => { loadQuotas() }, [loadQuotas])

  const saveLimits = async () => {
    setLimitsSaving(true)
    try {
      const res = await fetchCloudflareWorker(`${WORKER}/ai-limits`, {
        timeoutMs: 10_000,
        workerName: "Stats worker",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(limits),
      })
      if (!res.ok) {
        const errData = await readJsonSafe(res)
        throw new Error(errData?.error || "Failed to save limits")
      }
      setLimitsSaved(true)
      setTimeout(() => setLimitsSaved(false), 2000)
    } catch (e) {
      console.error(e)
      toast.error(
        isWorkerUnavailableError(e)
          ? "Limits service is temporarily unavailable."
          : e.message || "Failed to save limits.",
      )
    }
    finally { setLimitsSaving(false) }
  }

  useEffect(() => {
    // Let navigation tracking enqueue this view before the first snapshot.
    const timer = setTimeout(load, 0)
    return () => clearTimeout(timer)
  }, [load])

  useEffect(() => {
    const refreshDay = () => {
      if (document.visibilityState === "visible" && today?.date !== new Date().toISOString().slice(0, 10)) load()
    }
    const interval = setInterval(refreshDay, 60_000)
    document.addEventListener("visibilitychange", refreshDay)
    return () => {
      clearInterval(interval)
      document.removeEventListener("visibilitychange", refreshDay)
    }
  }, [load, today?.date])

  const summary = summarizeStats(today, history)
  const dayLabel = row => shortDate(row.date) + (row.date === today.date ? " ★" : "")
  const activityData = summary.rows.map(row => ({
    date: dayLabel(row), fullDate: row.date, isToday: row.date === today.date,
    "Active users": row.active_users ?? null,
    "Page views": row.page_views ?? null,
    "New signups": row.new_signups ?? null,
  }))
  const geminiData = summary.rows.map(row => ({
    date: dayLabel(row), isToday: row.date === today.date,
    Total: row.gemini_tokens_total ?? null,
    CGPA: row.gemini_tokens_cgpa ?? null,
    Timetable: row.gemini_tokens_timetable ?? null,
  }))
  const todayActive = today?.active_users
  const todayViews = today?.page_views
  const todaySignups = today?.new_signups
  const todayTokens = today?.gemini_tokens_total
  const todayEmails = today?.resend_emails_sent
  const coverage = summary.days + " of 30 days recorded"

  return (
    <div className="space-y-8 mx-auto max-w-7xl pb-10">

      {/* ── Header ── */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Platform Stats</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Daily totals use UTC · previous day archived at 00:05 UTC
          </p>
        </div>

        {/* ── Action buttons row ── */}
        <div className="flex items-center gap-2 shrink-0">
          {lastSync && (
            <span className="text-xs text-muted-foreground hidden sm:block">
              Updated {lastSync.toLocaleTimeString()}
            </span>
          )}

          <button
            onClick={() => { load(); loadQuotas(); loadStorageStats() }}
            disabled={loading || quotasLoading || storageLoading}
            className="flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-lg
                       border border-border hover:bg-muted transition-colors disabled:opacity-50">
            {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            Refresh
          </button>

          {/* Flush button - only shown if VITE_FLUSH_SECRET is defined */}
          <FlushButton onFlushed={load} />
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20
                        text-sm text-destructive flex items-center gap-2">
          <Info size={14} className="shrink-0" /> {error}
        </div>
      )}

      {/* ── TODAY LIVE ── */}
      <Section
        title="Today (UTC)"
        hint="Use Refresh for the latest totals. Events can arrive a few seconds after a visit."
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard icon={Users} label="Active users" value={fmt(todayActive)}
            accent="#3b82f6" loading={loading} />
          <StatCard icon={Eye} label="Page views" value={fmt(todayViews)}
            accent="#8b5cf6" loading={loading}
            sub="page loads and navigation" />
          <StatCard icon={UserPlus} label="New signups" value={fmt(todaySignups)}
            accent="#10b981" loading={loading} />
          <StatCard icon={Mail} label="Emails sent" value={fmt(todayEmails)}
            accent="#f59e0b" loading={loading} />
        </div>
      </Section>

      {/* ── 30-DAY SUMMARY ── */}
      <Section
        title="30-day summary"
        hint={today?.tracking_since
          ? "Distinct users are counted from " + today.tracking_since + " UTC. Missing days are left blank."
          : "Distinct users require the updated statistics service. Missing days are left blank."}
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard icon={Users} label="MAU (30 days)" value={fmt(summary.mau)}
            accent="#3b82f6" sub="distinct accounts" loading={loading} />
          <StatCard icon={TrendingUp} label="WAU (7 days)" value={fmt(summary.wau)}
            accent="#8b5cf6" sub="distinct accounts" loading={loading} />
          <StatCard icon={Sparkles} label="Gemini tokens" value={fmt(summary.tokens)}
            accent="#ec4899" sub={coverage} loading={loading} />
          <StatCard icon={Mail} label="Emails sent" value={fmt(summary.emails)}
            accent="#f59e0b" sub={coverage} loading={loading} />
        </div>
      </Section>

      {/* ── USER ACTIVITY CHART ── */}
      <Section
        title="User activity - last 14 days + today ★"
        hint="Page views count initial loads and changes of page. Active users count each signed-in account once per UTC day. Gaps indicate missing records."
      >
        <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
          {selected && (
            <div className="mb-4 p-3 rounded-lg bg-muted/60 border border-border
                            flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-semibold text-foreground">{selected.date}</span>
              <div className="flex items-center gap-4 text-xs">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-500" />
                  {fmt(selected["Active users"])} users
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-violet-500" />
                  {fmt(selected["Page views"])} views
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  {fmt(selected["New signups"])} signups
                </span>
              </div>
              <button onClick={() => setSelected(null)}
                className="text-[11px] text-muted-foreground hover:text-foreground">✕</button>
            </div>
          )}

          {activityData.length === 0 ? (
            <EmptyChart message="No data yet. Visit a few pages then click Refresh - or wait for midnight flush." />
          ) : (
            <ScrollChart data={activityData} minWidth={Math.max(500, activityData.length * 80)} height={240}>
              <BarChart
                data={activityData}
                barGap={2}
                barCategoryGap="35%"
                onClick={(d) => d?.activePayload && setSelected(d.activePayload[0]?.payload)}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--color-border-tertiary, rgba(0,0,0,0.08))"
                  vertical={false}
                />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: "currentColor", opacity: 0.5 }}
                  axisLine={false} tickLine={false} interval={0} tickMargin={8}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: "currentColor", opacity: 0.5 }}
                  axisLine={false} tickLine={false} width={30} allowDecimals={false}
                />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: "rgba(128,128,128,0.06)", radius: 4 }} />
                <Legend wrapperStyle={{ fontSize: 11, paddingTop: 16 }} iconType="circle" iconSize={8} />
                <Bar dataKey="Active users" fill="#3b82f6" radius={[4, 4, 0, 0]} maxBarSize={16} cursor="pointer">
                  {activityData.map((entry, i) => (
                    <Cell key={i} fill={entry.isToday ? "#2563eb" : "#3b82f6"} fillOpacity={entry.isToday ? 1 : 0.75} />
                  ))}
                </Bar>
                <Bar dataKey="Page views" fill="#8b5cf6" radius={[4, 4, 0, 0]} maxBarSize={16} cursor="pointer">
                  {activityData.map((entry, i) => (
                    <Cell key={i} fill={entry.isToday ? "#7c3aed" : "#8b5cf6"} fillOpacity={entry.isToday ? 1 : 0.75} />
                  ))}
                </Bar>
                <Bar dataKey="New signups" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={16} cursor="pointer">
                  {activityData.map((entry, i) => (
                    <Cell key={i} fill={entry.isToday ? "#059669" : "#10b981"} fillOpacity={entry.isToday ? 1 : 0.75} />
                  ))}
                </Bar>
              </BarChart>
            </ScrollChart>
          )}
        </div>
      </Section>

      {/* ── GEMINI TOKEN CHART ── */}
      <Section
        title="Gemini token usage - last 14 days + today ★"
        hint="Tokens are tracked per tool call. Total = CGPA + Timetable + any future tools."
      >
        <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
          {geminiData.every(d => d["Total"] === 0) ? (
            <EmptyChart message="No Gemini calls tracked yet. Use the CGPA AI Scan or Timetable AI Scan to generate data." />
          ) : (
            <ScrollChart data={geminiData} minWidth={Math.max(500, geminiData.length * 80)} height={220}>
              <LineChart data={geminiData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-tertiary, rgba(0,0,0,0.08))" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "currentColor", opacity: 0.5 }} axisLine={false} tickLine={false} interval={0} />
                <YAxis tick={{ fontSize: 11, fill: "currentColor", opacity: 0.5 }} axisLine={false} tickLine={false} width={42} allowDecimals={false} />
                <Tooltip content={<ChartTooltip />} cursor={{ stroke: "rgba(128,128,128,0.15)", strokeWidth: 1 }} />
                <Legend wrapperStyle={{ fontSize: 11, paddingTop: 16 }} iconType="circle" iconSize={8} />
                <Line dataKey="Total" stroke="#ec4899" strokeWidth={2.5} dot={{ r: 3, fill: "#ec4899" }} activeDot={{ r: 5 }} />
                <Line dataKey="CGPA" stroke="#f97316" strokeWidth={1.5} dot={{ r: 2, fill: "#f97316" }} strokeDasharray="5 3" activeDot={{ r: 4 }} />
                <Line dataKey="Timetable" stroke="#a855f7" strokeWidth={1.5} dot={{ r: 2, fill: "#a855f7" }} strokeDasharray="5 3" activeDot={{ r: 4 }} />
              </LineChart>
            </ScrollChart>
          )}

          {/* ── Top token users today ── */}
          <div className="mt-4 pt-4 border-t border-border">
            <button
              onClick={() => setUsersExpanded(v => !v)}
              className="w-full flex items-center justify-between text-left group">
              <div className="flex items-center gap-2">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70">
                  Top token users today
                </p>
                {(today?.top_token_users?.length ?? 0) > 0 && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-pink-500/10 text-pink-500">
                    {today.top_token_users.length}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-muted-foreground/50 group-hover:text-muted-foreground transition-colors">
                <span className="text-[10px]">{usersExpanded ? "collapse" : "expand"}</span>
                {usersExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </div>
            </button>

            {usersExpanded && (
              <div className="mt-3 space-y-1.5">
                {loading ? (
                  <div className="flex items-center gap-2 py-3">
                    <Loader2 size={13} className="animate-spin text-muted-foreground" />
                    <span className="text-xs text-muted-foreground">Loading…</span>
                  </div>
                ) : !today?.top_token_users?.length ? (
                  <p className="text-xs text-muted-foreground py-3 text-center">No AI scans recorded today yet.</p>
                ) : (
                  <>
                    <div className="grid text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/50 px-2 mb-2"
                      style={{ gridTemplateColumns: "1fr 80px 60px 60px 44px" }}>
                      <span>User ID</span>
                      <span className="text-right">Tokens</span>
                      <span className="text-right">CGPA</span>
                      <span className="text-right">TT</span>
                      <span className="text-right">Scans</span>
                    </div>
                    {today.top_token_users.map((u, i) => {
                      const isHeavy = u.tokens > 20000
                      const isMid = u.tokens > 8000
                      const tokenColor = isHeavy ? "text-red-500" : isMid ? "text-amber-500" : "text-emerald-500"
                      return (
                        <div key={u.userId}
                          className={`grid items-center px-2 py-2 rounded-lg text-xs transition-colors hover:bg-muted/40
                                      ${i === 0 ? "bg-pink-500/5 border border-pink-500/10" : "border border-transparent"}`}
                          style={{ gridTemplateColumns: "1fr 80px 60px 60px 44px" }}>
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`shrink-0 w-4 h-4 rounded text-[10px] font-bold flex items-center justify-center
                                             ${i === 0 ? "bg-pink-500 text-white" : "bg-muted text-muted-foreground"}`}>
                              {i + 1}
                            </span>
                            <a href={`/profile/${usernameMap[u.userId] ?? u.userId}`}
                              target="_blank" rel="noopener noreferrer" title={u.userId}
                              className="text-[11px] text-primary hover:underline truncate font-medium">
                              {usernameMap[u.userId] ?? `${u.userId.slice(0, 8)}…`}
                            </a>
                          </div>
                          <span className={`text-right font-bold tabular-nums ${tokenColor}`}>{fmt(u.tokens)}</span>
                          <span className="text-right tabular-nums text-muted-foreground">{fmt(u.cgpa)}</span>
                          <span className="text-right tabular-nums text-muted-foreground">{fmt(u.timetable)}</span>
                          <span className="text-right tabular-nums font-semibold text-foreground">{u.scans}</span>
                        </div>
                      )
                    })}
                    <p className="text-[10px] text-muted-foreground/40 text-right pt-1">
                      User IDs truncated · resets at midnight UTC
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </Section>

      {/* ── AI SCAN LIMITS ── */}
      <Section
        title="AI scan limits - per user per day"
        hint="Controls how many Gemini AI Scans each user can trigger per day. Resets at midnight UTC. Stored in Cloudflare KV - takes effect immediately."
      >
        <div className="rounded-xl border border-border bg-card px-5 py-5">
          {limitsLoading ? (
            <div className="flex items-center gap-2 py-4">
              <Loader2 size={14} className="animate-spin text-muted-foreground" />
              <span className="text-xs text-muted-foreground">Loading limits…</span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 mb-5">
                {[
                  { key: "cgpa", label: "CGPA Calculator", sub: "~500–2k tokens/scan", color: "#f97316", maxForBar: 20 },
                  { key: "timetable", label: "Timetable Builder", sub: "~9.5k tokens/scan", color: "#a855f7", maxForBar: 5 },
                ].map(({ key, label, sub, color, maxForBar }) => (
                  <div key={key} className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-foreground">{label}</p>
                        <p className="text-[11px] text-muted-foreground">{sub}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => setLimits(l => ({ ...l, [key]: Math.max(0, (l[key] ?? 1) - 1) }))}
                          className="w-7 h-7 rounded-lg border border-border flex items-center justify-center
                               text-muted-foreground hover:text-foreground hover:bg-muted transition-colors font-bold text-sm">
                          −
                        </button>
                        <input
                          type="number" min="0" max="99"
                          value={limits[key] ?? ""}
                          onChange={e => setLimits(l => ({ ...l, [key]: Math.max(0, parseInt(e.target.value) || 0) }))}
                          className="w-12 h-7 text-center text-sm font-bold rounded-lg border border-border
                               bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary
                               [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <button
                          onClick={() => setLimits(l => ({ ...l, [key]: (l[key] ?? 0) + 1 }))}
                          className="w-7 h-7 rounded-lg border border-border flex items-center justify-center
                               text-muted-foreground hover:text-foreground hover:bg-muted transition-colors font-bold text-sm">
                          +
                        </button>
                      </div>
                    </div>
                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                      <div className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(((limits[key] ?? 0) / maxForBar) * 100, 100)}%`, background: color }} />
                    </div>
                    <p className="text-[10px] text-muted-foreground/60">
                      Est. max tokens/user/day: ~{((limits[key] ?? 0) * (key === "timetable" ? 9500 : 1500)).toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between pt-4 border-t border-border gap-3 flex-wrap">
                <p className="text-[11px] text-muted-foreground/60">
                  Stored in Cloudflare KV · applies globally to all users instantly
                </p>
                <button
                  onClick={saveLimits}
                  disabled={limitsSaving}
                  className={`flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-lg transition-colors
              ${limitsSaved
                      ? "border border-emerald-400/60 text-emerald-500 bg-emerald-500/5"
                      : "bg-primary text-primary-foreground hover:bg-primary/90"}
              ${limitsSaving ? "opacity-50 cursor-not-allowed" : ""}`}>
                  {limitsSaved ? "✓ Saved!" : limitsSaving ? "Saving…" : "Save limits"}
                </button>
              </div>
            </>
          )}
        </div>
      </Section>

      {/* ── STORAGE MANAGEMENT ── */}
      <Section
        title="Storage Management - Dual Backend"
        hint="Appwrite has a 2GB limit. Cloudflare R2 provides much larger storage. New uploads go to the active provider."
      >
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main Controls */}
          <GlassCard className="lg:col-span-1 flex flex-col justify-between">
            <div>
              <p className="text-sm font-semibold text-foreground">Active Storage Provider</p>
              <p className="text-[11px] text-muted-foreground mt-1 mb-4">
                Routing all new uploads to the selected backend. Deletions are cross-backend.
              </p>

              <div className="space-y-2">
                {[
                  { id: "appwrite", label: "Appwrite Bucket", icon: DatabaseZap, color: "#ef4444" },
                  { id: "cloudflare", label: "Cloudflare R2", icon: Zap, color: "#f59e0b" }
                ].map((prov) => (
                  <button
                    key={prov.id}
                    disabled={storageToggling || storageLoading}
                    onClick={() => handleToggleStorage(prov.id)}
                    className={`w-full flex items-center justify-between p-3 rounded-xl border transition-all
                                ${storageStats.activeProvider === prov.id
                        ? "bg-primary/10 border-primary shadow-[0_0_15px_rgba(59,130,246,0.1)]"
                        : "bg-card/40 border-border/40 hover:border-border hover:bg-card/60"}`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center`}
                        style={{ background: `${prov.color}15`, color: prov.color }}>
                        <prov.icon size={14} />
                      </div>
                      <span className={`text-xs font-semibold ${storageStats.activeProvider === prov.id ? "text-foreground" : "text-muted-foreground"}`}>
                        {prov.label}
                      </span>
                    </div>
                    {storageStats.activeProvider === prov.id && (
                      <div className="flex items-center gap-1 text-[10px] font-bold text-primary uppercase tracking-tighter">
                        <CheckCircle2 size={12} /> Active
                      </div>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {storageToggling && (
              <div className="mt-4 flex items-center gap-2 text-[10px] text-primary animate-pulse font-medium">
                <Loader2 size={10} className="animate-spin" /> Updating global configuration…
              </div>
            )}
          </GlassCard>

          {/* Usage Stats Content */}
          <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <GlassCard className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-red-500/10 text-red-500 flex items-center justify-center">
                    <DatabaseZap size={13} />
                  </div>
                  <span className="text-xs font-bold text-foreground">Appwrite Usage</span>
                </div>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-500/10 text-red-500 uppercase">Limit: 2GB</span>
              </div>

              <div className="space-y-3">
                <QuotaBar
                  label="Storage Space"
                  used={storageStats.appwrite.totalSize / (1024 * 1024 * 1024)}
                  limit={2}
                  color="#ef4444"
                  note={formatFileSize(storageStats.appwrite.totalSize)}
                />
                <div className="pt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>File Count</span>
                  <span className="font-semibold text-foreground">{storageStats.appwrite.fileCount}</span>
                </div>
              </div>
            </GlassCard>

            <GlassCard className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-amber-500/10 text-amber-500 flex items-center justify-center">
                    <Zap size={13} />
                  </div>
                  <span className="text-xs font-bold text-foreground">Cloudflare R2</span>
                </div>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-500 uppercase">Limit: 10GB</span>
              </div>

              <div className="space-y-3">
                <QuotaBar
                  label="Used Capacity"
                  used={storageStats.cloudflare.totalSize / (1024 * 1024 * 1024)}
                  limit={10}
                  color="#f59e0b"
                  note={formatFileSize(storageStats.cloudflare.totalSize)}
                />
                <div className="pt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>File Count</span>
                  <span className="font-semibold text-foreground">{storageStats.cloudflare.fileCount}</span>
                </div>
              </div>
            </GlassCard>
          </div>
        </div>
      </Section>

      {/* ── SERVICE QUOTAS ── */}
      {/*
        FIX: CF GraphQL token is consumed server-side inside the Cloudflare Worker.
             The correct secret name is CF_API_TOKEN (set via `wrangler secret put CF_API_TOKEN`).
             VITE_ prefixed vars are browser-only and have no effect here.
      */}
      <Section
        title="Service quotas - free tier limits"
        hint="Usage comes from each provider. Unavailable data is shown separately from zero usage."
      >
        <div className="rounded-xl border border-border bg-card px-5 py-5 space-y-5">

          <QuotaBar
            label="Cloudflare Worker requests (today)"
            note="Cloudflare Analytics"
            used={usageOrNull(cfWorkerStats, "today")} limit={100_000} color="#3b82f6"
          />
          <QuotaBar
            label="Cloudflare Worker requests (this month)"
            note="Cloudflare Analytics"
            used={usageOrNull(cfWorkerStats, "monthly")} limit={1_000_000} color="#60a5fa"
          />

          {cfWorkerStats.kv && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5 pt-2 border-t border-border/40">
              <QuotaBar
                label="CF KV Reads (today)"
                used={cfWorkerStats.kv.today.read} limit={100_000} color="#10b981"
              />
              <QuotaBar
                label="CF KV Writes (today)"
                used={cfWorkerStats.kv.today.write} limit={1_000} color="#f59e0b"
              />
              <QuotaBar
                label="CF KV Lists (today)"
                used={cfWorkerStats.kv.today.list} limit={1_000} color="#3b82f6"
              />
              <QuotaBar
                label="CF KV Deletes (today)"
                used={cfWorkerStats.kv.today.delete} limit={1_000} color="#ef4444"
              />
            </div>
          )}

          {quotasLoading ? (
            <div className="flex items-center gap-2 py-1">
              <Loader2 size={11} className="animate-spin text-muted-foreground/60" />
              <span className="text-[11px] text-muted-foreground/60">Loading email &amp; quota data…</span>
            </div>
          ) : (
            <>
              <QuotaBar
                label="Resend emails (this month)"
                note="(live · Resend API)"
                used={usageOrNull(resendStats, "monthly")} limit={resendStats.monthlyLimit} color="#f59e0b"
              />
              <QuotaBar
                label="Resend emails (today)"
                note="(live · daily limit)"
                used={usageOrNull(resendStats, "daily")} limit={resendStats.dailyLimit} color="#fbbf24"
              />
              <QuotaBar
                label="ImprovMX forwards — daily limit"
                note={improvMxStats.live ? "(live)" : "(plan limit · daily used unavailable via API)"}
                used={usageOrNull(improvMxStats, "dailyUsed")} limit={improvMxStats.dailyLimit} color="#34d399"
              />
            </>
          )}

          <QuotaBar label="Gemini 2.5 Flash tokens" note="(daily free limit)" used={todayTokens} limit={1_000_000} color="#ec4899" />

          <QuotaBar
            label="Appwrite function executions (last 30 days)"
            note={appwriteExecs.live ? "(live · Appwrite SDK)" : "(est. · check worker credentials)"}
            used={usageOrNull(appwriteExecs, "count")} limit={appwriteExecs.limit} color="#8b5cf6"
          />

          <p className="text-[11px] text-muted-foreground/50 pt-1 border-t border-border">
            CF Workers: 100k req/day · 1M/month · Resend: 3k/month, 100/day · ImprovMX: {improvMxStats.dailyLimit}/day · Gemini Flash: 1M tokens/day · Appwrite Functions: 750k exec/month
          </p>
        </div>
      </Section>

    </div>
  )
}
