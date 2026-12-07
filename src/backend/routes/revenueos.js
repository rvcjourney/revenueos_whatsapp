/**
 * API for RevenueOS: /api/v1/integrations/revenueos
 *
 * Protected by the X-RevenueOS-Key header, not by a login. client_reference (the project) decides
 * which account's data is used. Nothing is sent until a draft is approved and then started, and
 * the account's own sending limits always apply.
 */
const crypto = require('crypto')
const express = require('express')
const router = express.Router()
const { getDb, getMainDb } = require('../database')
const { normalizePhone, isUnsubscribed } = require('../phone')
const { parseSchedule } = require('../pacing')
const { isMultiUser, runInWorkspace } = require('../workspace')
const { projects, PROJECT_KEY } = require('../supabase-sync')
const { hashPassword, verifyPassword } = require('./users')
const { recordSent } = require('../pacing')
const { runCampaign, cancelCampaign, assignDevice } = require('../scheduler')
const { getDeviceStatus, keepConnecting, getQRCode, disconnectDevice, sendTextMessage } = require('../whatsapp')

const MAX_RECIPIENTS = 1000
const MIN_KEY_LENGTH = 32
const FIELDS = ['name', 'company', 'city', 'custom', 'phone']

class ApiError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra }
}

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest()

router.use((req, res, next) => {
  const key = process.env.REVENUEOS_KEY || ''
  if (!isMultiUser() || key.length < MIN_KEY_LENGTH) return res.status(503).json({ error: 'The RevenueOS API is not set up on this server' })
  if (!crypto.timingSafeEqual(sha(req.get('X-RevenueOS-Key') || ''), sha(key))) return res.status(401).json({ error: 'Wrong or missing X-RevenueOS-Key' })
  next()
})

// Runs the handler inside the workspace of the project's account
const inProject = (handler) => (req, res) => {
  const fail = (e) => {
    if (!(e instanceof ApiError)) console.error('[RevenueOS]', e)
    res.status(e instanceof ApiError ? e.status : 500).json({ error: e instanceof ApiError ? e.message : 'Internal error', ...e.extra })
  }
  try {
    const ref = req.body?.client_reference || req.query.client_reference
    if (typeof ref !== 'string' || !ref) throw new ApiError(400, 'client_reference is required')
    // Prefer the account tied to this project (auto-provisioned); fall back to the SUPABASE_PROJECTS env map.
    let user = getMainDb().prepare('SELECT id FROM users WHERE is_active = 1 AND client_reference = ?').get(ref)
    if (!user) {
      const email = [...projects()].find(([, r]) => r === ref)?.[0]
      user = email && getMainDb().prepare('SELECT id FROM users WHERE is_active = 1 AND email = ?').get(email)
    }
    if (!user) throw new ApiError(404, 'No account is linked to this client_reference')
    runInWorkspace(user.id, () => handler(req, res, { db: getDb(), userId: user.id }))
  } catch (e) {
    fail(e)
  }
}

const text = (v, max, label) => {
  if (v === undefined || v === null) return ''
  if (!['string', 'number'].includes(typeof v)) throw new ApiError(400, `${label} must be text`)
  if (String(v).length > max) throw new ApiError(400, `${label} is too long (max ${max})`)
  return String(v).replace(/\0/g, '').trim()
}

function pickDevice(db, wanted) {
  const all = db.prepare('SELECT * FROM devices').all()
  if (!all.length) throw new ApiError(409, 'Link a phone in the app first (Devices)')
  if (wanted === undefined || wanted === null || wanted === '') {
    if (all.length === 1) return all[0]
  } else {
    const w = String(wanted).trim().toLowerCase()
    const found = all.filter((d) => String(d.id) === w || d.name.toLowerCase() === w)
    if (found.length === 1) return found[0]
  }
  throw new ApiError(400, 'device must be one of these names or ids', { devices: all.map((d) => ({ id: d.id, name: d.name })) })
}

function readMessage(message) {
  if (!message || typeof message !== 'object') throw new ApiError(400, 'message is required')
  const template = text(message.template, 4000, 'message.template')
  if (!template) throw new ApiError(400, 'message.template is required')
  if (message.media_url) throw new ApiError(400, 'message.media_url is not supported yet; use null')
  const shared = {}
  for (const [k, v] of Object.entries(message.variables || {})) shared[k.toLowerCase()] = text(v, 500, `message.variables.${k}`)
  const unknown = [...new Set([...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1].toLowerCase()))].filter((k) => !FIELDS.includes(k) && !(k in shared))
  if (unknown.length) throw new ApiError(400, `No value for {${unknown.join('}, {')}}. Add it to message.variables`)
  // One pass, so a "{name}" inside someone's data is not filled in again
  return { template, render: (r) => template.replace(/\{(\w+)\}/g, (_, k) => (k.toLowerCase() in shared ? shared[k.toLowerCase()] : r[k.toLowerCase()] || '')) }
}

function readRecipients(db, list, render) {
  if (!Array.isArray(list) || !list.length) throw new ApiError(400, 'recipients must be a non-empty list')
  if (list.length > MAX_RECIPIENTS) throw new ApiError(400, `At most ${MAX_RECIPIENTS} recipients per launch`)
  const seen = new Set()
  const ok = []
  const skipped = []
  for (const [i, r] of list.entries()) {
    if (!r || typeof r !== 'object') throw new ApiError(400, `recipients[${i}] must be an object`)
    const phone = normalizePhone(text(r.phone, 40, `recipients[${i}].phone`))
    const reason = phone.length < 8 || phone.length > 15 ? 'invalid_phone' : seen.has(phone) ? 'duplicate' : isUnsubscribed(db, phone) ? 'unsubscribed' : null
    if (reason) { skipped.push({ index: i, reason }); continue }
    seen.add(phone)
    const person = { phone }
    for (const f of ['name', 'company', 'city', 'custom']) person[f] = text(r[f], 300, `recipients[${i}].${f}`)
    // A per-recipient `message` (the Brain's personalized text) is sent as-is; otherwise fall back to the template.
    const own = typeof r.message === 'string' && r.message.trim() ? text(r.message, 4000, `recipients[${i}].message`) : ''
    ok.push({ phone, name: person.name, text: own || render(person) })
  }
  return { ok, skipped }
}

const byReference = (db, reference) => db.prepare('SELECT * FROM campaigns WHERE external_ref = ?').get(String(reference))

function describe(db, c) {
  const counts = {}
  for (const r of db.prepare('SELECT status, COUNT(*) n FROM messages WHERE campaign_id = ? GROUP BY status').all(c.id)) counts[r.status] = r.n
  const device = db.prepare('SELECT id, name FROM devices WHERE id = ?').get(c.device_id)
  return {
    campaign_id: c.id, reference: c.external_ref, status: c.status, approved: !!c.approved_at, pause_reason: c.pause_reason || null,
    recipients_created: c.total_contacts, messages: counts, replied: c.replied_count || 0,
    device: device ? { id: device.id, name: device.name, status: getDeviceStatus(device.id) } : null,
  }
}

function find(db, req) {
  const c = byReference(db, req.params.reference)
  if (!c) throw new ApiError(404, 'No campaign with this reference')
  return c
}

router.post('/launch', inProject((req, res, { db, userId }) => {
  const b = req.body
  const reference = text(b.reference, 120, 'reference')
  if (!/^[\w.:-]+$/.test(reference)) throw new ApiError(400, 'reference is required (letters, numbers and . _ : - only)')
  const existing = byReference(db, reference)
  if (existing) return res.json({ ...describe(db, existing), duplicate: true })
  if (b.auto_start) throw new ApiError(400, 'auto_start must be false: approve and start the draft instead')

  const device = pickDevice(db, b.device)
  const { template, render } = readMessage(b.message)
  let schedule
  try { schedule = parseSchedule(b.schedule) } catch (e) { throw new ApiError(400, e.message) }
  const { ok, skipped } = readRecipients(db, b.recipients, render)
  if (!ok.length) throw new ApiError(400, 'No recipient can be messaged', { skipped })

  db.exec('BEGIN')
  try {
    const id = Number(db.prepare(`INSERT INTO campaigns (name, device_id, total_contacts, created_by, external_ref, template_text, schedule_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(reference, device.id, ok.length, userId, reference, template, schedule ? JSON.stringify(schedule) : null).lastInsertRowid)
    const add = db.prepare("INSERT INTO messages (campaign_id, device_id, phone_number, contact_name, message_text, status, campaign_type) VALUES (?, ?, ?, ?, ?, 'pending', 'MARKETING')")
    for (const r of ok) add.run(id, device.id, r.phone, r.name || null, r.text)
    // Supersede this account's earlier RevenueOS drafts: a new campaign makes old, unapproved drafts stale,
    // so nobody can accidentally start them and they stop cluttering the dashboard. Only RevenueOS drafts
    // (external_ref set) are touched, and never the new one — a started campaign is not a draft either.
    db.prepare("UPDATE campaigns SET status = 'cancelled' WHERE status = 'draft' AND external_ref IS NOT NULL AND id != ?").run(id)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  res.status(201).json({ ...describe(db, byReference(db, reference)), skipped })
}))

router.get('/devices', inProject((req, res, { db }) => {
  res.json({ devices: db.prepare('SELECT id, name, phone_number FROM devices').all().map((d) => ({ id: d.id, name: d.name, phone: d.phone_number, status: getDeviceStatus(d.id) })) })
}))

router.get('/campaigns/:reference', inProject((req, res, { db }) => res.json(describe(db, find(db, req)))))

router.get('/campaigns/:reference/samples', inProject((req, res, { db }) => {
  const c = find(db, req)
  res.json({ reference: c.external_ref, samples: db.prepare('SELECT phone_number AS phone, contact_name, message_text AS text FROM messages WHERE campaign_id = ? ORDER BY id LIMIT 5').all(c.id) })
}))

router.post('/campaigns/:reference/approve', inProject((req, res, { db }) => {
  const c = find(db, req)
  if (c.status !== 'draft') throw new ApiError(409, `This campaign is already ${c.status}`)
  db.prepare('UPDATE campaigns SET approved_at = COALESCE(approved_at, CURRENT_TIMESTAMP) WHERE id = ?').run(c.id)
  res.json(describe(db, byReference(db, c.external_ref)))
}))

router.post('/campaigns/:reference/start', inProject((req, res, { db }) => {
  const c = find(db, req)
  if (c.status !== 'draft') throw new ApiError(409, `This campaign is already ${c.status}`)
  if (!c.approved_at) throw new ApiError(409, 'Approve this campaign first')
  if (getDeviceStatus(assignDevice(db, c)) !== 'connected') throw new ApiError(409, 'The phone is not connected')
  runCampaign(c.id).catch(console.error)
  res.json(describe(db, byReference(db, c.external_ref)))
}))

router.post('/campaigns/:reference/cancel', inProject((req, res, { db }) => {
  const c = find(db, req)
  if (['completed', 'cancelled'].includes(c.status)) throw new ApiError(409, `This campaign is already ${c.status}`)
  cancelCampaign(c.id)
  res.json(describe(db, byReference(db, c.external_ref)))
}))

// ─── Account + device linking (so RevenueOS can acknowledge the account and link a phone in-place) ───

// Ensure the project's account exists, created from the project's own email + password (same model as
// Email/Calls — nothing to sign up by hand). Idempotent: returns the project's account if there is one.
// An existing account is attached only with its own password, and never taken from another project.
router.post('/account', (req, res) => {
  try {
    const ref = text(req.body?.client_reference, 120, 'client_reference')
    if (!PROJECT_KEY.test(ref)) throw new ApiError(400, 'client_reference is required (letters, numbers, _ and - only)')
    const email = text(req.body?.email, 254, 'email').toLowerCase()
    const password = String(req.body?.password || '')
    const main = getMainDb()

    let user = main.prepare('SELECT * FROM users WHERE is_active = 1 AND client_reference = ?').get(ref)
    if (!user) {
      if (!email) throw new ApiError(400, 'No account yet: send email and password to create it')
      const existing = main.prepare('SELECT * FROM users WHERE email = ?').get(email)
      if (existing) {
        if (!existing.is_active || !verifyPassword(password, existing.password_hash))
          throw new ApiError(403, 'An account with this email already exists, and this password does not open it')
        if (existing.client_reference && existing.client_reference !== ref)
          throw new ApiError(409, 'This account is already linked to another project')
        main.prepare('UPDATE users SET client_reference = ? WHERE id = ?').run(ref, existing.id)
        user = main.prepare('SELECT * FROM users WHERE id = ?').get(existing.id)
      } else {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, 'Enter a valid email')
        if (password.length < 8 || password.length > 200) throw new ApiError(400, 'password must be at least 8 characters')
        const info = main.prepare('INSERT INTO users (name, email, password_hash, role, is_active, client_reference) VALUES (?, ?, ?, ?, 1, ?)')
          .run(email.split('@')[0], email, hashPassword(password), 'user', ref)
        user = main.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid)
      }
    }

    runInWorkspace(user.id, () => {
      const db = getDb()
      const devices = db.prepare('SELECT id, name, phone_number FROM devices').all()
        .map((d) => ({ id: d.id, name: d.name, phone: d.phone_number, status: getDeviceStatus(d.id) }))
      res.json({ exists: true, email: user.email, created_at: user.created_at, devices, connected: devices.some((d) => d.status === 'connected') })
    })
  } catch (e) {
    if (!(e instanceof ApiError)) console.error('[RevenueOS] account ensure:', e)
    res.status(e instanceof ApiError ? e.status : 500).json({ error: e instanceof ApiError ? e.message : 'Internal error' })
  }
})

// Does this project have a WhatsApp account, and is a phone linked? (inProject 404s if there is none.)
router.get('/account', inProject((req, res, { db, userId }) => {
  const user = getMainDb().prepare('SELECT email, name, created_at FROM users WHERE id = ?').get(userId)
  const devices = db.prepare('SELECT id, name, phone_number FROM devices').all()
    .map((d) => ({ id: d.id, name: d.name, phone: d.phone_number, status: getDeviceStatus(d.id) }))
  res.json({
    exists: true,
    email: user?.email || null,
    created_at: user?.created_at || null,
    devices,
    connected: devices.some((d) => d.status === 'connected'),
  })
}))

// Start linking a phone. Poll GET /devices/:id for the QR, then the 'connected' status.
// A device that never got linked is reused, so trying again doesn't pile up devices.
router.post('/devices', inProject((req, res, { db, userId }) => {
  const spare = db.prepare("SELECT id FROM devices WHERE phone_number IS NULL OR phone_number = '' ORDER BY id DESC").all()
    .find((d) => getDeviceStatus(d.id) !== 'connected')
  if (spare) {
    if (getDeviceStatus(spare.id) !== 'connecting') keepConnecting(spare.id)
    return res.json({ device_id: spare.id, status: 'connecting', reused: true })
  }
  const name = text(req.body?.name, 60, 'name') || `RevenueOS ${new Date().toISOString().slice(0, 10)}`
  const id = Number(db.prepare("INSERT INTO devices (name, status, created_by) VALUES (?, 'disconnected', ?)").run(name, userId).lastInsertRowid)
  keepConnecting(id)
  res.status(201).json({ device_id: id, status: 'connecting' })
}))

// One device's live status + QR (a data URL, ready for <img src>). qr is null once connected.
router.get('/devices/:id', inProject((req, res, { db }) => {
  const d = db.prepare('SELECT id, name, phone_number FROM devices WHERE id = ?').get(Number(req.params.id))
  if (!d) throw new ApiError(404, 'No such device')
  res.json({ device_id: d.id, name: d.name, phone: d.phone_number, status: getDeviceStatus(d.id), qr: getQRCode(d.id) })
}))

// Send one test WhatsApp message from a connected device, to check the account end-to-end (like the
// test email / test call). Responds after the send resolves so the UI can show success or the exact error.
router.post('/devices/:id/test', inProject((req, res, { db }) => {
  const d = db.prepare('SELECT id FROM devices WHERE id = ?').get(Number(req.params.id))
  if (!d) throw new ApiError(404, 'No such device')
  if (getDeviceStatus(d.id) !== 'connected') throw new ApiError(409, 'The phone is not connected')
  const phone = normalizePhone(text(req.body?.phone, 40, 'phone'))
  if (phone.length < 8 || phone.length > 15) throw new ApiError(400, 'A valid phone number (country code, no +) is required')
  if (isUnsubscribed(db, phone)) throw new ApiError(409, 'This number asked not to be messaged (STOP)')
  const message = text(req.body?.message, 1000, 'message') || 'Test message from RevenueOS ✅'
  sendTextMessage(d.id, `${phone}@s.whatsapp.net`, message)
    .then(() => { recordSent(db, d.id, phone, message); res.json({ ok: true, phone }) }) // counts toward the daily limit
    .catch((e) => res.status(502).json({ error: `Send failed: ${e?.message || 'unknown error'}` }))
}))

// Re-scan the QR for an existing device (e.g. it dropped off). A connected phone is left alone:
// reconnecting logs it out.
router.post('/devices/:id/reconnect', inProject((req, res, { db }) => {
  const d = db.prepare('SELECT id FROM devices WHERE id = ?').get(Number(req.params.id))
  if (!d) throw new ApiError(404, 'No such device')
  if (getDeviceStatus(d.id) === 'connected') throw new ApiError(409, 'This phone is connected; reconnecting would log it out')
  Promise.resolve(disconnectDevice(d.id)).catch(() => {}).finally(() => keepConnecting(d.id))
  res.json({ device_id: d.id, status: 'connecting' })
}))

router.use((req, res) => res.status(404).json({ error: 'Not found' }))

module.exports = router
