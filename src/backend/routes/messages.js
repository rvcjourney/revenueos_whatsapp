const express = require('express')
const router = express.Router()
const path = require('path')
const multer = require('multer')
const { getDb } = require('../database')
const { sendTextMessage, sendMediaMessage, sendButtonMessage, getDeviceStatus, checkWhatsAppNumber, broadcastEvent } = require('../whatsapp')

// Track active bulk sends so they can be cancelled mid-loop
const activeBulkSends = new Map() // sendId -> { cancelled: false }

function processVariables(text, contact) {
  if (!text) return ''
  return text
    .replace(/\{name\}/gi,   contact.name         || '')
    .replace(/\{phone\}/gi,  contact.phone_number || '')
    .replace(/\{email\}/gi,  contact.email        || '')
    .replace(/\{group\}/gi,  contact.group_tag    || '')
    .replace(/\{city\}/gi,   contact.city         || '')
    .replace(/\{custom\}/gi, contact.custom       || '')
}

const {
  MAX_CONSECUTIVE_FAILURES, loadPacing, nextDelayMs, nextBreakMs, nextBreakAfter,
  isWithinHours, dailyLimitResumeAt, recordSent,
} = require('../pacing')
const { normalizePhone, isUnsubscribed } = require('../phone')
const { currentWorkspace, uploadsTmpDir, keepWorkspace } = require('../workspace')

const ALLOWED_MIME = new Set([
  'image/jpeg','image/png','image/gif','image/webp',
  'video/mp4','video/3gpp',
  'audio/mpeg','audio/ogg','audio/mp4','audio/aac',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword','application/vnd.ms-excel',
])

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsTmpDir(req.user.userId)),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname)
    const base = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9._-]/g, '_')
    cb(null, `${base}_${Date.now()}${ext}`)
  },
})

function fileFilter(req, file, cb) {
  if (ALLOWED_MIME.has(file.mimetype)) return cb(null, true)
  cb(new Error(`File type "${file.mimetype}" is not allowed`))
}

const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 }, fileFilter })

// POST send single message
router.post('/send', keepWorkspace(upload.single('media')), async (req, res) => {
  const { device_id, phone_number, message_text } = req.body
  if (!device_id || !phone_number || !message_text)
    return res.status(400).json({ error: 'device_id, phone_number, message_text required' })

  if (getDeviceStatus(device_id) !== 'connected')
    return res.status(400).json({ error: 'Device not connected' })

  const phone = normalizePhone(phone_number)
  const jid = `${phone}@s.whatsapp.net`
  const db = getDb()
  const contact = db.prepare('SELECT * FROM contacts WHERE phone_number = ?').get(phone) || {}
  const finalText = processVariables(message_text, contact)

  if (isUnsubscribed(db, phone))
    return res.status(400).json({ error: 'This person asked not to be messaged (unsubscribed).' })
  if (dailyLimitResumeAt(db, device_id, loadPacing(db)))
    return res.status(400).json({ error: 'Daily message limit reached for this device.' })

  try {
    if (req.file) {
      const mime = req.file.mimetype
      const mediaType = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'document'
      await sendMediaMessage(device_id, jid, req.file.path, finalText, mediaType)
    } else {
      await sendTextMessage(device_id, jid, finalText)
    }
    recordSent(db, device_id, phone, finalText, req.file?.path)
    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// POST bulk send (no campaign tracking)
router.post('/send-bulk', async (req, res) => {
  const { device_id, message_text, media_path, media_type, buttons } = req.body
  const phone_numbers = Array.isArray(req.body.phone_numbers)
    ? [...new Set(req.body.phone_numbers.map((p) => normalizePhone(p) || String(p)))] : []
  if (!device_id || !phone_numbers.length || !message_text)
    return res.status(400).json({ error: 'device_id, phone_numbers, message_text required' })

  if (getDeviceStatus(device_id) !== 'connected')
    return res.status(400).json({ error: 'Device not connected' })

  const startPace = loadPacing(getDb())
  if (!isWithinHours(startPace))
    return res.status(400).json({ error: 'Outside your sending hours (Settings). Create a campaign to send later automatically.' })
  if (dailyLimitResumeAt(getDb(), device_id, startPace))
    return res.status(400).json({ error: 'Daily message limit reached for this device. Create a campaign to continue automatically.' })

  const parsedButtons = Array.isArray(buttons) && buttons.length > 0 ? buttons : null
  const sendId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  activeBulkSends.set(sendId, { cancelled: false, workspace: currentWorkspace() })

  res.json({ success: true, total: phone_numbers.length, sendId })

  // Fire-and-forget sending with delay — broadcasts SSE progress events
  ;(async () => {
    let sent = 0
    let failed = 0
    const total = phone_numbers.length
    const db = getDb()
    let wasCancelled = false
    let stopReason = null
    let failuresInARow = 0
    let untilBreak = nextBreakAfter(startPace)
    // Ends early when the user presses Stop
    const wait = async (ms) => {
      const until = Date.now() + ms
      while (Date.now() < until && !activeBulkSends.get(sendId)?.cancelled)
        await new Promise((r) => setTimeout(r, Math.min(1000, Math.max(1, until - Date.now()))))
    }

    for (let idx = 0; idx < phone_numbers.length; idx++) {
      const phone = phone_numbers[idx]
      const isLast = idx === phone_numbers.length - 1

      // Check for cancel signal before each message
      if (activeBulkSends.get(sendId)?.cancelled) {
        wasCancelled = true
        break
      }

      const pace = loadPacing(db)
      if (!isWithinHours(pace)) stopReason = 'Sending hours ended'
      else if (dailyLimitResumeAt(db, device_id, pace)) stopReason = 'Daily limit reached'
      else if (getDeviceStatus(device_id) !== 'connected') stopReason = 'Device disconnected'
      else if (failuresInARow >= MAX_CONSECUTIVE_FAILURES) stopReason = 'Too many failures in a row'
      if (stopReason) break

      const clean = normalizePhone(phone)
      if (clean.length < 7) {
        failed++
        broadcastEvent('send_progress', { device_id, phone: clean, status: 'failed', error: 'Invalid number', sent, failed, total })
        // Still delay so rapid invalid-number bursts don't hammer the loop
        if (!isLast) await new Promise((r) => setTimeout(r, 500))
        continue
      }

      const jid = `${clean}@s.whatsapp.net`
      const contact = db.prepare('SELECT * FROM contacts WHERE phone_number = ?').get(clean) || {}
      if (isUnsubscribed(db, clean)) {
        failed++
        broadcastEvent('send_progress', { device_id, phone: clean, status: 'failed', error: 'Unsubscribed, skipped', sent, failed, total })
        continue
      }
      const finalText = processVariables(message_text, contact)
      try {
        if (parsedButtons) {
          await sendButtonMessage(device_id, jid, finalText, parsedButtons, media_path, media_type || 'document')
        } else if (media_path) {
          await sendMediaMessage(device_id, jid, media_path, finalText, media_type || 'document')
        } else {
          await sendTextMessage(device_id, jid, finalText)
        }
        sent++
        failuresInARow = 0
        // Save to messages table for audit trail
        try {
          db.prepare(
            "INSERT INTO messages (device_id, phone_number, message_text, media_path, status, sent_at) VALUES (?, ?, ?, ?, 'sent', CURRENT_TIMESTAMP)"
          ).run(device_id, clean, finalText, media_path || null)
        } catch {}
        broadcastEvent('send_progress', { device_id, phone: clean, status: 'sent', sent, failed, total })
      } catch (err) {
        failed++
        failuresInARow++
        const errMsg = err.message || 'Unknown error'
        console.error(`[send-bulk] Failed → ${clean}:`, errMsg)
        // Save failed attempt too
        try {
          db.prepare(
            "INSERT INTO messages (device_id, phone_number, message_text, media_path, status, error_reason) VALUES (?, ?, ?, ?, 'failed', ?)"
          ).run(device_id, clean, finalText, media_path || null, errMsg.slice(0, 200))
        } catch {}
        broadcastEvent('send_progress', { device_id, phone: clean, status: 'failed', error: errMsg, sent, failed, total })
      }
      // Skip delay after the last recipient so send_complete fires immediately
      if (!isLast) {
        if (--untilBreak <= 0) {
          untilBreak = nextBreakAfter(pace)
          const ms = nextBreakMs(pace)
          broadcastEvent('send_progress', { device_id, phone: `Taking a break, continues in ${Math.round(ms / 60000)} min`, status: 'break', sent, failed, total })
          await wait(ms)
        } else {
          await wait(nextDelayMs(pace))
        }
      }
    }

    activeBulkSends.delete(sendId)
    broadcastEvent('send_complete', { device_id, sent, failed, total, cancelled: wasCancelled, stopReason, remaining: Math.max(0, total - sent - failed) })
  })()
})

// POST cancel an active bulk send
router.post('/cancel-bulk', (req, res) => {
  const { sendId } = req.body
  if (!sendId) return res.status(400).json({ error: 'sendId required' })
  const ctrl = activeBulkSends.get(sendId)
  if (!ctrl || ctrl.workspace !== currentWorkspace()) return res.status(404).json({ error: 'Send not found or already complete' })
  ctrl.cancelled = true
  res.json({ success: true })
})

// POST reply to received message
router.post('/reply', async (req, res) => {
  const { device_id, to_number, message_text } = req.body
  if (!device_id || !to_number || !message_text)
    return res.status(400).json({ error: 'device_id, to_number, message_text required' })

  if (getDeviceStatus(device_id) !== 'connected')
    return res.status(400).json({ error: 'Device not connected' })

  const jid = `${normalizePhone(to_number)}@s.whatsapp.net`
  try {
    await sendTextMessage(device_id, jid, message_text)
    recordSent(getDb(), device_id, jid.split('@')[0], message_text)
    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// GET received messages
router.get('/received', (req, res) => {
  const db = getDb()
  const { device_id, search, limit = 100, offset = 0, campaign_id, client_id, campaign_replies_only } = req.query
  const safeLimit = Math.min(Math.max(1, parseInt(limit) || 100), 2000)
  const isAdmin = req.user?.role === 'admin'
  const uid = req.user?.userId

  let sql = `
    SELECT r.*, d.name AS device_name,
      c.name AS campaign_name, cl.name AS client_name, cl.id AS client_id_val
    FROM received_messages r
    LEFT JOIN devices d ON d.id = r.device_id
    LEFT JOIN campaigns c ON c.id = r.campaign_id
    LEFT JOIN clients cl ON cl.id = c.client_id
    WHERE 1=1`
  const params = []

  // Staff only see messages linked to their own campaigns (or unlinked messages)
  if (!isAdmin) {
    sql += ` AND (r.campaign_id IS NULL OR c.created_by = ? OR c.created_by IS NULL)`
    params.push(uid)
  }

  if (campaign_replies_only === '1') { sql += ' AND r.campaign_id IS NOT NULL' }
  if (device_id)   { sql += ' AND r.device_id = ?';   params.push(device_id) }
  if (campaign_id) { sql += ' AND r.campaign_id = ?';  params.push(campaign_id) }
  if (client_id)   { sql += ' AND c.client_id = ?';    params.push(client_id) }
  if (search) {
    sql += ' AND (r.from_number LIKE ? OR r.from_name LIKE ? OR r.message_text LIKE ?)'
    params.push(`%${search}%`, `%${search}%`, `%${search}%`)
  }

  sql += ' ORDER BY r.received_at DESC LIMIT ? OFFSET ?'
  params.push(safeLimit, parseInt(offset))

  const messages = db.prepare(sql).all(...params)
  const countSql = isAdmin
    ? 'SELECT COUNT(*) as n FROM received_messages'
    : `SELECT COUNT(*) as n FROM received_messages r LEFT JOIN campaigns c ON c.id = r.campaign_id WHERE (r.campaign_id IS NULL OR c.created_by = ? OR c.created_by IS NULL)`
  const total = isAdmin
    ? db.prepare(countSql).get().n
    : db.prepare(countSql).get(uid).n
  res.json({ messages, total })
})

// DELETE received message
router.delete('/received/:id', (req, res) => {
  getDb().prepare('DELETE FROM received_messages WHERE id = ?').run(req.params.id)
  res.json({ success: true })
})

// POST check WhatsApp numbers (filter)
router.post('/filter', async (req, res) => {
  const { device_id, phone_numbers } = req.body
  if (!device_id || !phone_numbers?.length)
    return res.status(400).json({ error: 'device_id and phone_numbers required' })
  if (getDeviceStatus(device_id) !== 'connected')
    return res.status(400).json({ error: 'Device not connected' })

  const valid = [], invalid = []
  for (const phone of phone_numbers) {
    try {
      const ok = await checkWhatsAppNumber(device_id, phone)
      ok ? valid.push(phone) : invalid.push(phone)
    } catch {
      invalid.push(phone)
    }
    await new Promise((r) => setTimeout(r, 500)) // avoid flooding
  }
  res.json({ valid, invalid, total: phone_numbers.length })
})

module.exports = router
