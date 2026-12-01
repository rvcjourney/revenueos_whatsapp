const express = require('express')
const router = express.Router()
const multer = require('multer')
const path = require('path')
const fs = require('fs')
const { getDb } = require('../database')
const { normalizePhone } = require('../phone')
const { checkWhatsAppNumber, getDeviceStatus } = require('../whatsapp')

const { uploadsTmpDir, keepWorkspace } = require('../workspace')
const upload = multer({
  storage: multer.diskStorage({ destination: (req, file, cb) => cb(null, uploadsTmpDir(req.user.userId)) }),
  limits: { fileSize: 50 * 1024 * 1024 },
})

function userFilter(req) {
  return req.user?.role === 'admin' ? null : req.user?.userId
}


// GET contacts (with optional filters and server-side pagination)
router.get('/', (req, res) => {
  const db = getDb()
  const { group, subscribed, search, valid_wa, client_id, limit = 100, offset = 0 } = req.query
  const safeLimit = Math.min(Math.max(1, parseInt(limit) || 100), 5000)
  let where = 'WHERE 1=1'
  const params = []

  if (group)       { where += ' AND group_tag = ?';        params.push(group) }
  if (subscribed !== undefined) { where += ' AND is_subscribed = ?'; params.push(Number(subscribed)) }
  if (valid_wa !== undefined)   { where += ' AND is_valid_whatsapp = ?'; params.push(Number(valid_wa)) }
  if (client_id)   { where += ' AND client_id = ?';        params.push(client_id) }
  if (search) {
    where += ' AND (name LIKE ? OR phone_number LIKE ?)'
    params.push(`%${search}%`, `%${search}%`)
  }

  const total = db.prepare(`SELECT COUNT(*) as n FROM contacts ${where}`).get(...params).n
  const contacts = db.prepare(`SELECT * FROM contacts ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...params, safeLimit, parseInt(offset))
  res.json({ contacts, total, limit: safeLimit, offset: parseInt(offset) })
})

// GET distinct group tags
router.get('/groups', (req, res) => {
  const db = getDb()
  const rows = db.prepare("SELECT DISTINCT group_tag FROM contacts WHERE group_tag IS NOT NULL AND group_tag != ''").all()
  res.json(rows.map((r) => r.group_tag))
})

// GET export CSV — must be before /:id to avoid being swallowed by the wildcard
router.get('/export', (req, res) => {
  const db = getDb()
  const contacts = db.prepare('SELECT * FROM contacts').all()
  const header = 'name,phone_number,email,group_tag,is_subscribed,city,custom'
  // Quote every cell; a leading = + - @ would run as a formula in Excel
  const cell = (v) => {
    const s = String(v ?? '')
    return '"' + (/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"'
  }
  const rows = contacts.map((c) =>
    [cell(c.name), cell(c.phone_number), cell(c.email), cell(c.group_tag), c.is_subscribed, cell(c.city), cell(c.custom)].join(','))
  const csv = [header, ...rows].join('\n')
  res.setHeader('Content-Type', 'text/csv')
  res.setHeader('Content-Disposition', 'attachment; filename=contacts.csv')
  res.send(csv)
})

// GET single contact
router.get('/:id', (req, res) => {
  const db = getDb()
  const c = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id)
  if (!c) return res.status(404).json({ error: 'Not found' })
  res.json(c)
})

// POST add contact
router.post('/', (req, res) => {
  const { name, email, group_tag, client_id, city, custom } = req.body
  const phone_number = normalizePhone(req.body.phone_number)
  if (!phone_number) return res.status(400).json({ error: 'phone_number required' })
  const db = getDb()
  try {
    const r = db.prepare(
      'INSERT INTO contacts (name, phone_number, email, group_tag, client_id, created_by, city, custom) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(name || '', phone_number, email || '', group_tag || '', client_id || null, req.user.userId, city || '', custom || '')
    res.json(db.prepare('SELECT * FROM contacts WHERE id = ?').get(r.lastInsertRowid))
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Phone number already exists' })
    res.status(500).json({ error: e.message })
  }
})

// PUT update contact
router.put('/:id', (req, res) => {
  const db = getDb()
  const old = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id)
  if (!old) return res.status(404).json({ error: 'Not found' })
  const pick = (k) => req.body[k] ?? old[k]
  const phone = req.body.phone_number === undefined ? old.phone_number : normalizePhone(req.body.phone_number)
  if (!phone) return res.status(400).json({ error: 'phone_number required' })
  try {
    // is_subscribed is not editable here: a form opened before someone replied STOP
    // would subscribe them again. Use /unsubscribe and /resubscribe.
    db.prepare(
      'UPDATE contacts SET name=?, phone_number=?, email=?, group_tag=?, client_id=?, city=?, custom=? WHERE id=?'
    ).run(pick('name'), phone, pick('email'), pick('group_tag'), pick('client_id') || null, pick('city'), pick('custom'), req.params.id)
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Phone number already exists' })
    return res.status(500).json({ error: e.message })
  }
  res.json(db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id))
})

// DELETE contact
router.delete('/:id', (req, res) => {
  getDb().prepare('DELETE FROM contacts WHERE id = ?').run(req.params.id)
  res.json({ success: true })
})

// POST bulk add from pasted numbers
router.post('/bulk-add', (req, res) => {
  const { numbers, entries, group_tag, client_id } = req.body
  // Support new entries:[{name,phone}] format and old numbers:[] format
  const items = Array.isArray(entries) && entries.length
    ? entries
    : (Array.isArray(numbers) ? numbers.map((n) => ({ name: '', phone: n })) : [])
  if (items.length === 0)
    return res.status(400).json({ error: 'numbers or entries array required' })

  const db = getDb()
  const upsert = db.prepare(`
    INSERT INTO contacts (name, phone_number, group_tag, client_id, created_by, email, city, custom) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(phone_number) DO UPDATE SET
      name      = CASE WHEN excluded.name != '' THEN excluded.name ELSE name END,
      group_tag = CASE WHEN excluded.group_tag != '' THEN excluded.group_tag ELSE group_tag END,
      client_id = COALESCE(excluded.client_id, client_id),
      email     = CASE WHEN excluded.email != '' THEN excluded.email ELSE email END,
      city      = CASE WHEN excluded.city != '' THEN excluded.city ELSE city END,
      custom    = CASE WHEN excluded.custom != '' THEN excluded.custom ELSE custom END
  `)
  let added = 0, updated = 0, skipped = 0
  db.exec('BEGIN')
  try {
    for (const item of items) {
      const phone = normalizePhone(item.phone)
      if (!phone || phone.length < 7) { skipped++; continue }
      try {
        const before = db.prepare('SELECT id FROM contacts WHERE phone_number = ?').get(phone)
        upsert.run(item.name || '', phone, item.group_tag || group_tag || '', client_id || null, req.user.userId, item.email || '', item.city || '', item.custom || '')
        before ? updated++ : added++
      } catch { skipped++ }
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    return res.status(500).json({ error: e.message })
  }
  res.json({ added, updated, skipped })
})

// POST bulk delete
router.post('/bulk-delete', (req, res) => {
  const { ids } = req.body
  if (!ids?.length) return res.status(400).json({ error: 'ids required' })
  const db = getDb()
  const del = db.prepare('DELETE FROM contacts WHERE id = ?')
  db.exec('BEGIN')
  try {
    for (const id of ids) del.run(id)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  res.json({ deleted: ids.length })
})

// Parse a single CSV line respecting double-quoted fields that may contain commas/newlines.
function parseCSVLine(line) {
  const cols = []
  let cur = ''
  let inQuote = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuote && line[i + 1] === '"') { cur += '"'; i++ } // escaped quote
      else inQuote = !inQuote
    } else if (ch === ',' && !inQuote) {
      cols.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  cols.push(cur.trim())
  return cols
}

// POST import CSV
router.post('/import', keepWorkspace(upload.single('file')), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' })
  const content = fs.readFileSync(req.file.path, 'utf-8')
  try { fs.unlinkSync(req.file.path) } catch {}

  // Normalise line endings, drop empty lines
  const lines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim())
  if (lines.length === 0) return res.json({ imported: 0, skipped: 0 })

  // With a header row, columns can be in any order; without one they follow POSITIONS
  const POSITIONS = ['name', 'phone', 'email', 'group', 'city', 'custom']
  const ALIASES = {
    name: ['name', 'full name', 'contact name', 'customer name'],
    phone: ['phone_number', 'phone number', 'phone', 'mobile', 'mobile number', 'number', 'whatsapp'],
    email: ['email', 'email address', 'mail'],
    group: ['group_tag', 'group tag', 'group', 'tag', 'category'],
    city: ['city', 'town', 'location'],
    custom: ['custom', 'custom field', 'note', 'notes'],
    subscribed: ['is_subscribed', 'subscribed'],
  }
  const firstCols = parseCSVLine(lines[0].replace(/^\uFEFF/, '')).map((c) => c.toLowerCase())
  const hasHeader = firstCols.some((c) => ALIASES.phone.includes(c))
  const column = {}
  if (hasHeader) for (const [key, names] of Object.entries(ALIASES)) column[key] = firstCols.findIndex((c) => names.includes(c))
  else POSITIONS.forEach((key, i) => { column[key] = i })
  const startRow = hasHeader ? 1 : 0

  const db = getDb()
  const stmt = db.prepare(`
    INSERT INTO contacts (name, phone_number, email, group_tag, created_by, city, custom, is_subscribed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(phone_number) DO UPDATE SET
      name      = CASE WHEN excluded.name != '' THEN excluded.name ELSE name END,
      email     = CASE WHEN excluded.email != '' THEN excluded.email ELSE email END,
      group_tag = CASE WHEN excluded.group_tag != '' THEN excluded.group_tag ELSE group_tag END,
      city      = CASE WHEN excluded.city != '' THEN excluded.city ELSE city END,
      custom    = CASE WHEN excluded.custom != '' THEN excluded.custom ELSE custom END,
      is_subscribed = MIN(is_subscribed, excluded.is_subscribed)
  `)
  let imported = 0, updated = 0, skipped = 0
  db.exec('BEGIN')
  try {
    for (let i = startRow; i < lines.length; i++) {
      const cols = parseCSVLine(lines[i])
      const get = (key) => (column[key] >= 0 ? cols[column[key]] || '' : '')
      const cleanPhone = normalizePhone(get('phone'))
      if (!cleanPhone || cleanPhone.length < 7) { skipped++; continue }
      try {
        const before = db.prepare('SELECT id FROM contacts WHERE phone_number = ?').get(cleanPhone)
        stmt.run(get('name'), cleanPhone, get('email'), get('group'), req.user.userId, get('city'), get('custom'), get('subscribed') === '0' ? 0 : 1)
        before ? updated++ : imported++
      } catch { skipped++ }
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    return res.status(500).json({ error: e.message })
  }
  res.json({ imported, updated, skipped })
})

// POST validate WhatsApp numbers
router.post('/validate', async (req, res) => {
  const { device_id, phone_numbers } = req.body
  if (!device_id || !phone_numbers?.length)
    return res.status(400).json({ error: 'device_id and phone_numbers required' })
  if (getDeviceStatus(device_id) !== 'connected')
    return res.status(400).json({ error: 'Device not connected' })

  const db = getDb()
  const results = []
  for (const phone of phone_numbers) {
    try {
      const isWA = await checkWhatsAppNumber(device_id, phone)
      db.prepare('UPDATE contacts SET is_valid_whatsapp = ? WHERE phone_number = ?').run(isWA ? 1 : 0, normalizePhone(phone))
      results.push({ phone, isWhatsApp: isWA })
    } catch (e) {
      results.push({ phone, isWhatsApp: false, error: e.message })
    }
  }
  res.json(results)
})

// POST unsubscribe
router.post('/:id/unsubscribe', (req, res) => {
  getDb().prepare('UPDATE contacts SET is_subscribed = 0 WHERE id = ?').run(req.params.id)
  res.json({ success: true })
})

// POST resubscribe
router.post('/:id/resubscribe', (req, res) => {
  getDb().prepare('UPDATE contacts SET is_subscribed = 1 WHERE id = ?').run(req.params.id)
  res.json({ success: true })
})

module.exports = router
