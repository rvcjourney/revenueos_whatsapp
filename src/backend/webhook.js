/**
 * Meta WhatsApp Webhook Handler
 * Handles: incoming messages, delivery status updates, read receipts
 */
require('dotenv').config()
const express = require('express')
const { getDb, getMainDb } = require('./database')
const { isMultiUser, runInWorkspace } = require('./workspace')
const { optOut, lastCampaignFor } = require('./phone')
const { markMessageRead } = require('./whatsapp-api')
const { addSSEClient, broadcastEvent } = require('./whatsapp-sse')

const router = express.Router()

const VERIFY_TOKEN = (() => {
  const t = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
  if (!t) console.warn('[Webhook] WHATSAPP_WEBHOOK_VERIFY_TOKEN not set — webhook verification will fail')
  return t || null
})()

function activeUserIds() {
  return getMainDb().prepare('SELECT id FROM users WHERE is_active = 1').all().map((u) => u.id)
}

// Web version: each user has their own verify token (API Setup page)
function isKnownVerifyToken(token) {
  if (!token) return false
  if (VERIFY_TOKEN && token === VERIFY_TOKEN) return true
  if (!isMultiUser()) return false
  return activeUserIds().some((id) => runInWorkspace(id, () =>
    !!getDb().prepare('SELECT 1 FROM api_credentials WHERE webhook_token = ?').get(String(token))))
}

// Users that own this Meta phone number. phone_number is only filled in by a successful
// "Test Connection", which proves ownership — otherwise anyone could type in someone
// else's phone_number_id and receive their messages.
function ownersOfPhoneId(phoneNumberId) {
  if (!phoneNumberId) return []
  return activeUserIds().filter((id) => runInWorkspace(id, () =>
    !!getDb().prepare("SELECT 1 FROM api_credentials WHERE phone_number_id = ? AND phone_number != ''").get(String(phoneNumberId))))
}

// ─── GET /webhook — Meta webhook verification ─────────────────────────────────
router.get('/', (req, res) => {
  const mode      = req.query['hub.mode']
  const token     = req.query['hub.verify_token']
  const challenge = req.query['hub.challenge']
  if (mode === 'subscribe' && isKnownVerifyToken(token)) {
    console.log('[Webhook] Verified successfully')
    return res.status(200).send(challenge)
  }
  console.warn('[Webhook] Verification failed — token mismatch')
  res.sendStatus(403)
})

// ─── POST /webhook — receive events from Meta ─────────────────────────────────
router.post('/', express.json(), async (req, res) => {
  res.sendStatus(200) // always ack immediately

  try {
    const body = req.body
    if (body.object !== 'whatsapp_business_account') return

    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        if (change.field !== 'messages') continue
        const value = change.value

        if (!isMultiUser()) {
          await handleChange(value)
          continue
        }
        for (const id of ownersOfPhoneId(value.metadata?.phone_number_id)) {
          await runInWorkspace(id, () => handleChange(value))
        }
      }
    }
  } catch (e) {
    console.error('[Webhook] Processing error:', e.message)
  }
})

async function handleChange(value) {
  for (const msg of value.messages || []) await handleIncomingMessage(msg, value.contacts?.[0])
  for (const status of value.statuses || []) await handleStatusUpdate(status)
}

// ─── Handle incoming message ──────────────────────────────────────────────────
async function handleIncomingMessage(msg, contactInfo) {
  const db = getDb()
  const fromNumber = msg.from
  const fromName   = contactInfo?.profile?.name || ''
  const waMessageId = msg.id
  const receivedAt  = new Date(parseInt(msg.timestamp) * 1000).toISOString()

  let messageText = ''
  let mediaPath   = ''

  switch (msg.type) {
    case 'text':
      messageText = msg.text?.body || ''
      break
    case 'image':
    case 'video':
    case 'audio':
    case 'document':
      messageText = msg[msg.type]?.caption || `[${msg.type}]`
      mediaPath   = msg[msg.type]?.id || ''
      break
    case 'button':
      messageText = msg.button?.text || ''
      break
    case 'interactive':
      messageText = msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || ''
      break
    default:
      messageText = `[${msg.type}]`
  }

  // Mark as read automatically
  try { await markMessageRead(waMessageId) } catch {}

  // Resolve device_id from api_credentials (Meta API uses a single phone number ID)
  let deviceId = null
  try {
    const cred = db.prepare('SELECT id FROM api_credentials ORDER BY id DESC LIMIT 1').get()
    if (cred) deviceId = cred.id
  } catch {}

  // Match campaign_id: look for a sent message to this number from any campaign
  let campaignId = null
  try {
    campaignId = lastCampaignFor(db, fromNumber)
  } catch {}

  // Save to received_messages
  const result = db.prepare(`
    INSERT INTO received_messages (device_id, from_number, from_name, message_text, media_path, received_at, wa_message_id, campaign_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(deviceId, fromNumber, fromName, messageText, mediaPath, receivedAt, waMessageId, campaignId)

  // Increment campaign reply count
  if (campaignId) {
    try { db.prepare('UPDATE campaigns SET replied_count = replied_count + 1 WHERE id = ?').run(campaignId) } catch {}
  }

  // Check auto-reply rules
  await checkAutoReply(fromNumber, messageText)

  // Check opt-out keywords
  if (/^(stop|unsubscribe|optout|opt out)$/i.test(messageText.trim())) {
    optOut(db, fromNumber)
    console.log(`[Webhook] Opt-out from ${fromNumber}`)
  }

  // Broadcast to SSE clients — same format as Baileys so frontend handles both
  broadcastEvent('new_message', {
    deviceId,
    from: fromNumber,
    name: fromName,
    text: messageText,
    time: receivedAt,
    campaignId,
  })
  console.log(`[Webhook] Incoming message from ${fromNumber}: ${messageText.slice(0, 50)}`)
}

// ─── Handle status update ─────────────────────────────────────────────────────
async function handleStatusUpdate(status) {
  const db = getDb()
  const waMessageId    = status.id
  const deliveryStatus = status.status // sent | delivered | read | failed
  const timestamp      = new Date(parseInt(status.timestamp) * 1000).toISOString()

  // Build update: always set delivery_status; set timestamps only when status arrives
  // Use COALESCE so earlier timestamps are never overwritten by later events
  const deliveredAt = (deliveryStatus === 'delivered' || deliveryStatus === 'read') ? timestamp : null
  const readAt      = deliveryStatus === 'read' ? timestamp : null

  db.prepare(`
    UPDATE messages
    SET delivery_status=?,
        delivered_at=COALESCE(delivered_at, ?),
        read_at=COALESCE(read_at, ?)
    WHERE wa_message_id=?
  `).run(deliveryStatus, deliveredAt, readAt, waMessageId)

  // Update analytics table
  if (deliveryStatus === 'delivered' || deliveryStatus === 'read' || deliveryStatus === 'failed') {
    const today = new Date().toISOString().split('T')[0]
    db.prepare(`
      INSERT INTO message_analytics (date, total_delivered) VALUES (?, 1)
      ON CONFLICT(date) DO UPDATE SET
        total_delivered = total_delivered + CASE WHEN ? = 'delivered' THEN 1 ELSE 0 END,
        total_read      = total_read      + CASE WHEN ? = 'read'      THEN 1 ELSE 0 END,
        total_failed    = total_failed    + CASE WHEN ? = 'failed'    THEN 1 ELSE 0 END
    `).run(today, deliveryStatus, deliveryStatus, deliveryStatus)
  }

  broadcastEvent('message_status', { waMessageId, status: deliveryStatus, timestamp })
}

// ─── Auto-reply check ─────────────────────────────────────────────────────────
async function checkAutoReply(fromNumber, messageText) {
  if (!messageText) return
  const db = getDb()
  const rules = db.prepare("SELECT * FROM autoreply_rules WHERE is_active=1").all()
  const text  = messageText.toLowerCase().trim()

  for (const rule of rules) {
    const keyword = rule.keyword.toLowerCase().trim()
    const matches =
      (rule.match_type === 'exact'    && text === keyword)   ||
      (rule.match_type === 'starts'   && text.startsWith(keyword)) ||
      (rule.match_type === 'contains' && text.includes(keyword))
    if (!matches) continue

    // Send auto-reply via Meta API
    try {
      const { sendTextMessage } = require('./whatsapp-api')
      await sendTextMessage(fromNumber, rule.reply_message)
      console.log(`[AutoReply] Sent to ${fromNumber}: ${rule.reply_message.slice(0, 40)}`)
    } catch (e) {
      console.error('[AutoReply] Send failed:', e.message)
    }
    break // first matching rule only
  }
}

module.exports = router
