const DAY = 86400000
export const utcDay = (time = Date.now(), offset = 0) =>
  new Date(time + offset * DAY).toISOString().slice(0, 10)

const validId = value => typeof value === "string" && /^[\w.-]{1,64}$/.test(value)

// Validate the entire batch before writing. A retry carries the original event IDs.
export function parseEvents(input, now) {
  if (!Array.isArray(input) || !input.length || input.length > 64) return null
  const events = []
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return null
    let { type, id, timestamp, userId, tokens, tool } = raw
    // Existing clients may finish an in-flight activity or scan during rollout.
    if (type === "activity" || (type === "gemini" && id == null)) {
      id = crypto.randomUUID()
      timestamp ??= now
      if (type === "activity") type = raw.isNewSignup ? "signup" : "view"
    }
    if (!validId(id) || !Number.isSafeInteger(timestamp) || timestamp < now - DAY ||
        timestamp > now + 300000 || !["view", "active", "signup", "resend", "gemini"].includes(type)) return null
    if ((userId != null && !validId(userId)) || (type === "active" && !userId)) return null
    if (type === "gemini" && (!["cgpa", "timetable"].includes(tool) ||
        !Number.isSafeInteger(tokens) || tokens < 0 || tokens > 10000000)) return null
    events.push({ id, type, date: utcDay(Math.min(timestamp, now)), userId, tokens, tool })
  }
  return events
}

export function emptyDay(date) {
  return {
    date, page_views: 0, active_users: 0, new_signups: 0, resend_emails_sent: 0,
    gemini_tokens_total: 0, gemini_tokens_cgpa: 0, gemini_tokens_timetable: 0,
  }
}

// One SQLite-backed Durable Object owns all daily counters. No network awaits
// occur inside the transaction that acknowledges an ID and updates its totals.
export class Ledger {
  constructor(storage, now = Date.now()) {
    this.storage = storage
    this.run = (query, ...args) => storage.sql.exec(query, ...args).toArray()
    this.run(`CREATE TABLE IF NOT EXISTS days (
      date TEXT PRIMARY KEY, page_views INTEGER DEFAULT 0, active_users INTEGER DEFAULT 0,
      new_signups INTEGER DEFAULT 0, resend_emails_sent INTEGER DEFAULT 0,
      gemini_tokens_total INTEGER DEFAULT 0, gemini_tokens_cgpa INTEGER DEFAULT 0,
      gemini_tokens_timetable INTEGER DEFAULT 0, revision INTEGER DEFAULT 0,
      archived INTEGER DEFAULT -1)`)
    this.run("CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, date TEXT)")
    this.run("CREATE INDEX IF NOT EXISTS receipt_date ON receipts(date)")
    this.run("CREATE TABLE IF NOT EXISTS users (date TEXT, userId TEXT, PRIMARY KEY(date, userId))")
    this.run(`CREATE TABLE IF NOT EXISTS scans (date TEXT, userId TEXT, tokens INTEGER,
      cgpa INTEGER, timetable INTEGER, scans INTEGER, PRIMARY KEY(date, userId))`)
    this.run("INSERT OR IGNORE INTO days(date) VALUES (?)", utcDay(now))
  }

  ingest(events) {
    return this.storage.transactionSync(() => {
      const deltas = new Map()
      for (const { id, date, type, userId, tokens, tool } of events) {
        if (!this.run("INSERT OR IGNORE INTO receipts VALUES (?, ?) RETURNING id", id, date).length) continue
        if (!deltas.has(date)) deltas.set(date, emptyDay(date))
        const d = deltas.get(date)
        if (type === "view") d.page_views++
        if (type === "signup") d.new_signups++
        if (type === "resend") d.resend_emails_sent++
        if (userId && this.run("INSERT OR IGNORE INTO users VALUES (?, ?) RETURNING userId", date, userId).length) {
          d.active_users++
        }
        if (type === "gemini") {
          d.gemini_tokens_total += tokens
          d["gemini_tokens_" + tool] += tokens
          if (userId) this.run(`INSERT INTO scans VALUES (?, ?, ?, ?, ?, 1)
            ON CONFLICT(date, userId) DO UPDATE SET tokens=tokens+excluded.tokens,
            cgpa=cgpa+excluded.cgpa, timetable=timetable+excluded.timetable, scans=scans+1`,
          date, userId, tokens, tool === "cgpa" ? tokens : 0, tool === "timetable" ? tokens : 0)
        }
      }
      for (const d of deltas.values()) {
        this.run("INSERT OR IGNORE INTO days(date) VALUES (?)", d.date)
        this.run(`UPDATE days SET page_views=page_views+?, active_users=active_users+?,
          new_signups=new_signups+?, resend_emails_sent=resend_emails_sent+?,
          gemini_tokens_total=gemini_tokens_total+?, gemini_tokens_cgpa=gemini_tokens_cgpa+?,
          gemini_tokens_timetable=gemini_tokens_timetable+?, revision=revision+1 WHERE date=?`,
        d.page_views, d.active_users, d.new_signups, d.resend_emails_sent,
        d.gemini_tokens_total, d.gemini_tokens_cgpa, d.gemini_tokens_timetable, d.date)
      }
    })
  }

  snapshot(now) {
    const date = utcDay(now)
    const [today] = this.run("SELECT * FROM days WHERE date=?", date)
    const [counts] = this.run(`SELECT COUNT(DISTINCT userId) AS mau,
      COUNT(DISTINCT CASE WHEN date >= ? THEN userId END) AS wau
      FROM users WHERE date BETWEEN ? AND ?`, utcDay(now, -6), utcDay(now, -29), date)
    const top = this.run(`SELECT userId, tokens, cgpa, timetable, scans FROM scans
      WHERE date=? ORDER BY tokens DESC, userId LIMIT 10`, date)
    const [{ since }] = this.run("SELECT MIN(date) AS since FROM days")
    return { ...publicDay(today ?? emptyDay(date)), ...counts, tracking_since: since, top_token_users: top }
  }

  forgetAccount(userId) {
    this.storage.transactionSync(() => {
      // Keep historical distinct-user counts without retaining the account ID.
      this.run("UPDATE users SET userId=? WHERE userId=?", "[deleted]:" + crypto.randomUUID(), userId)
      this.run("DELETE FROM scans WHERE userId=?", userId)
    })
  }

  history(now) {
    return this.run("SELECT * FROM days WHERE date >= ? AND date < ? ORDER BY date DESC",
      utcDay(now, -29), utcDay(now)).map(publicDay)
  }

  // Late events mark a previously archived day dirty again. Only archive dates
  // with a local source of truth, never overwrite older Appwrite rows with zeros.
  pending(now, requested) {
    const today = utcDay(now)
    this.run("INSERT OR IGNORE INTO days(date) VALUES (?)", today)
    const yesterday = utcDay(now, -1)
    if (this.run("SELECT 1 FROM days WHERE date < ? LIMIT 1", yesterday).length) {
      this.run("INSERT OR IGNORE INTO days(date) VALUES (?)", yesterday)
    }
    this.run("DELETE FROM receipts WHERE date < ?", yesterday)
    this.run("DELETE FROM scans WHERE date < ?", yesterday)
    this.run("DELETE FROM users WHERE date < ?", utcDay(now, -29))
    this.run("DELETE FROM days WHERE date < ? AND archived=revision", utcDay(now, -34))
    return requested
      ? this.run("SELECT * FROM days WHERE date=? AND date < ?", requested, today)
      : this.run("SELECT * FROM days WHERE date < ? AND archived!=revision ORDER BY date DESC LIMIT 10", today)
  }

  confirm(date, revision) {
    this.run("UPDATE days SET archived=? WHERE date=? AND revision=?", revision, date, revision)
  }
}

export function publicDay(row) {
  const { revision: _revision, archived: _archived, ...stats } = row
  return stats
}
