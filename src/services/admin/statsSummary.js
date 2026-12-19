const DAY = 86400000

export function usageOrNull(provider, key) {
  const value = provider?.[key]
  return provider?.live && Number.isFinite(value) && value >= 0 ? value : null
}

export function summarizeStats(today, history) {
  const end = Date.parse(today?.date)
  if (!Number.isFinite(end)) return { rows: [], tokens: null, emails: null, days: 0 }
  const dateAt = offset => new Date(end - offset * DAY).toISOString().slice(0, 10)
  // Older snapshots have entire runs of zeros from before tracking worked.
  // Preserve real observations and leave those unverified days as gaps.
  const byDate = new Map()
  for (const row of history) {
    if (!row?.date) continue
    if (row.date < today.tracking_since && !row.page_views && !row.active_users &&
        !row.new_signups && !row.gemini_tokens_total && !row.resend_emails_sent) continue
    byDate.set(row.date, row)
  }
  byDate.set(today.date, today)
  const dates = Array.from({ length: 30 }, (_, i) => dateAt(29 - i))
  const available = dates.filter(date => byDate.has(date))
  const total = key => {
    const values = available.map(date => byDate.get(date)[key])
    return values.every(Number.isFinite) ? values.reduce((sum, n) => sum + n, 0) : null
  }
  return {
    rows: dates.slice(-15).map(date => byDate.get(date) ?? { date }),
    days: available.length,
    tokens: total("gemini_tokens_total"),
    emails: total("resend_emails_sent"),
    // Distinct counts must be computed using identities in the Worker.
    mau: today.mau ?? null,
    wau: today.wau ?? null,
  }
}
