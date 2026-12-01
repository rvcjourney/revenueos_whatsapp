/**
 * Sending pace: random gaps, regular breaks, sending hours and a daily limit.
 * All values come from the user's settings and are clamped here, so bad input can't
 * turn the limits off by accident.
 */
const DAY_WINDOW_HOURS = 25 // slightly over a day, so the limit never overshoots
const MAX_CONSECUTIVE_FAILURES = 5
const OPT_OUT = /^\s*(stop|unsubscribe|optout|opt out)\s*[.!]?\s*$/i

function int(value, fallback, min, max) {
  const n = parseInt(value, 10)
  return Number.isNaN(n) ? fallback : Math.min(max, Math.max(min, n))
}

function minutesOfDay(value, fallback) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value || '')
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback
}

function safeTimezone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz || 'UTC'
  } catch {
    return 'UTC'
  }
}

function loadPacing(db) {
  const S = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]))
  const range = (a, b) => (a <= b ? [a, b] : [b, a])
  const [delayMin, delayMax] = range(int(S.default_delay_min, 8, 1, 600), int(S.default_delay_max, 25, 1, 600))
  const [breakMin, breakMax] = range(int(S.break_min_minutes, 3, 1, 240), int(S.break_max_minutes, 8, 1, 240))
  return {
    delayMin, delayMax, breakMin, breakMax,
    breakEvery: int(S.break_every, 25, 0, 1000), // 0 = no breaks
    dailyLimit: int(S.daily_limit, 50, 0, 100000), // 0 = no limit
    hoursEnabled: S.send_hours_enabled === '1',
    hoursStart: minutesOfDay(S.send_hours_start, 9 * 60),
    hoursEnd: minutesOfDay(S.send_hours_end, 20 * 60),
    timezone: safeTimezone(S.send_timezone),
    autoRetry: S.auto_retry === '1',
  }
}

const randomBetween = (min, max) => min + Math.random() * (max - min)
const nextDelayMs = (p) => Math.round(randomBetween(p.delayMin, p.delayMax) * 1000)
const nextBreakMs = (p) => Math.round(randomBetween(p.breakMin, p.breakMax) * 60000)
// How many messages until the next break (varies around the setting)
const nextBreakAfter = (p) => (p.breakEvery ? Math.max(1, Math.round(p.breakEvery * randomBetween(0.7, 1.3))) : Infinity)

function localMinutes(p, date) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: p.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date)
  const get = (t) => Number(parts.find((x) => x.type === t).value)
  return get('hour') * 60 + get('minute')
}

function isWithinHours(p, date = new Date()) {
  if (!p.hoursEnabled || p.hoursStart === p.hoursEnd) return true
  const now = localMinutes(p, date)
  return p.hoursStart < p.hoursEnd
    ? now >= p.hoursStart && now < p.hoursEnd
    : now >= p.hoursStart || now < p.hoursEnd // window crosses midnight
}

function nextOpening(p, date = new Date()) {
  const wait = (p.hoursStart - localMinutes(p, date) + 1440) % 1440
  return new Date(Math.floor(date.getTime() / 60000) * 60000 + wait * 60000)
}

// null while under the limit, otherwise the time when sending may continue
function dailyLimitResumeAt(db, deviceId, p) {
  const device = db.prepare('SELECT daily_limit FROM devices WHERE id = ?').get(deviceId)
  const limit = device?.daily_limit || p.dailyLimit // a limit set on the device wins
  if (!limit) return null
  const sent = db.prepare(
    `SELECT sent_at FROM messages WHERE device_id = ? AND status = 'sent' AND sent_at >= datetime('now', '-${DAY_WINDOW_HOURS} hours') ORDER BY sent_at ASC`
  ).all(deviceId)
  if (sent.length < limit) return null
  // A slot frees up when enough old messages leave the window (sent_at is UTC)
  const blocking = sent[sent.length - limit].sent_at
  return new Date(new Date(blocking.replace(' ', 'T') + 'Z').getTime() + DAY_WINDOW_HOURS * 3600000 + 120000)
}

// ─── Schedule of one campaign (RevenueOS API). It can only be stricter than the settings. ───
function parseSchedule(s) {
  if (s === undefined || s === null) return null
  if (typeof s !== 'object' || Array.isArray(s)) throw new Error('schedule must be an object')
  const out = {}
  if (s.timezone !== undefined) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: String(s.timezone) }) } catch { throw new Error('schedule.timezone is not a valid time zone') }
    out.timezone = String(s.timezone)
  }
  if (s.weekdays !== undefined) {
    if (!Array.isArray(s.weekdays) || !s.weekdays.length || s.weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 7)) throw new Error('schedule.weekdays must be a list of 1 (Monday) to 7 (Sunday)')
    out.weekdays = [...new Set(s.weekdays.map((d) => d || 7))]
  }
  if (s.window_start_local !== undefined || s.window_end_local !== undefined) {
    const [a, b] = [s.window_start_local, s.window_end_local].map((v) => minutesOfDay(String(v ?? '').slice(0, 5), null))
    if (a === null || b === null || a >= b) throw new Error('schedule.window_start_local must be before window_end_local (HH:MM)')
    out.start = a
    out.end = b
  }
  if ((out.weekdays || out.start !== undefined) && !out.timezone) throw new Error('schedule.timezone is required with weekdays or a time window')
  const num = (k, min, max) => {
    if (s[k] === undefined || s[k] === null) return
    if (!Number.isInteger(s[k]) || s[k] < min || s[k] > max) throw new Error(`schedule.${k} must be a whole number from ${min} to ${max}`)
    out[k] = s[k]
  }
  num('daily_limit', 1, 100000)
  num('min_gap_seconds', 1, 600)
  num('max_gap_seconds', 1, 600)
  if (out.min_gap_seconds > out.max_gap_seconds) throw new Error('schedule.min_gap_seconds must not be more than max_gap_seconds')
  return out
}

function withSchedule(p, s) {
  if (!s) return p
  const delayMin = Math.max(p.delayMin, s.min_gap_seconds || 0)
  return { ...p, delayMin, delayMax: Math.max(p.delayMax, s.max_gap_seconds || 0, delayMin) }
}

function scheduleClock(s) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: s.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return (ms) => {
    const v = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]))
    const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(v.weekday) + 1
    const minute = Number(v.hour) * 60 + Number(v.minute)
    return (!s.weekdays || s.weekdays.includes(day)) && (s.start === undefined || (minute >= s.start && minute < s.end))
  }
}

// null while the schedule allows sending, otherwise when it next does
function scheduleResumeAt(s, date = new Date()) {
  if (!s || (!s.weekdays && s.start === undefined)) return null
  const open = scheduleClock(s)
  let t = date.getTime()
  if (open(t)) return null
  t = Math.floor(t / 60000) * 60000
  for (let i = 0; i < 8 * 1440; i++) if (open((t += 60000))) return new Date(t)
  return new Date(t)
}

function campaignLimitResumeAt(db, campaignId, s) {
  if (!s?.daily_limit) return null
  const sent = db.prepare(
    `SELECT sent_at FROM messages WHERE campaign_id = ? AND status = 'sent' AND sent_at >= datetime('now', '-${DAY_WINDOW_HOURS} hours') ORDER BY sent_at ASC`
  ).all(campaignId)
  if (sent.length < s.daily_limit) return null
  const blocking = sent[sent.length - s.daily_limit].sent_at
  return new Date(new Date(blocking.replace(' ', 'T') + 'Z').getTime() + DAY_WINDOW_HOURS * 3600000 + 120000)
}

// Single messages, inbox replies and auto replies also count toward the daily limit
function recordSent(db, deviceId, phone, text, mediaPath) {
  try {
    db.prepare(
      "INSERT INTO messages (device_id, phone_number, message_text, media_path, status, sent_at) VALUES (?, ?, ?, ?, 'sent', CURRENT_TIMESTAMP)"
    ).run(deviceId, phone, text || '', mediaPath || null)
  } catch (e) {
    console.error('[Pacing] Could not record sent message:', e.message)
  }
}

module.exports = {
  MAX_CONSECUTIVE_FAILURES, OPT_OUT, loadPacing, nextDelayMs, nextBreakMs, nextBreakAfter,
  isWithinHours, nextOpening, dailyLimitResumeAt, recordSent,
  parseSchedule, withSchedule, scheduleResumeAt, campaignLimitResumeAt,
}
