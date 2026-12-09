const path = require('path')
const fs = require('fs')
const QRCode = require('qrcode')
const { getDb } = require('./database')
const { broadcastEvent, addSSEClient } = require('./whatsapp-sse')

const { normalizePhone, senderPhone, optOut, lastCampaignFor } = require('./phone')
const { OPT_OUT, recordSent } = require('./pacing')
const { onMessagesUpdate, onReceiptUpdate, phoneForLid } = require('./receipts')
const { isMultiUser, dataDir, uploadsDir, scopedKey, bindWorkspace } = require('./workspace')

function resolveMediaPath(mediaPath) {
  if (!mediaPath) return null
  if (isMultiUser()) {
    // media_path comes from the client: only ever read inside this user's uploads folder
    const root = uploadsDir()
    const full = path.isAbsolute(mediaPath) && mediaPath.startsWith(root + path.sep)
      ? path.resolve(mediaPath)
      : path.resolve(root, mediaPath.replace(/^[/\\]+/, '').replace(/^uploads[/\\]+/, ''))
    if (!full.startsWith(root + path.sep)) throw new Error('Invalid media path')
    return full
  }
  // Already an absolute Windows path
  if (/^[A-Za-z]:[\\/]/.test(mediaPath)) return mediaPath
  // URL-style /uploads/file — resolve against user data dir
  return path.join(dataDir(), mediaPath.replace(/^[/\\]+/, ''))
}

const deviceKey = (deviceId) => String(scopedKey(deviceId))

// In-memory state (keys are workspace-scoped, see deviceKey)
const sessions = new Map()   // deviceId -> { socket, status }
const qrCodes = new Map()    // deviceId -> qrDataUrl
// Auto-reply cooldown: "deviceId:jid" -> timestamp of last auto-reply
// Prevents reply loops when two contacts or devices both have matching rules.
const autoReplyCooldown = new Map() // key -> Date.now()
const AUTO_REPLY_COOLDOWN_MS = 60_000 // 60 seconds per contact per device

// Lazy-load Baileys (ESM) via dynamic import
let _baileys = null
async function getBaileys() {
  if (!_baileys) {
    _baileys = await import('@whiskeysockets/baileys')
  }
  return _baileys
}

let _boom = null
async function getBoom() {
  if (!_boom) {
    _boom = await import('@hapi/boom')
  }
  return _boom
}

function getSessionsDir(deviceId) {
  const dir = path.join(dataDir(), 'sessions', String(deviceId))
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  return dir
}

// WhatsApp refuses outdated web versions (error 405, and no QR code), and the version listed by
// Baileys can be months old, so ask WhatsApp itself first.
let lastGoodVersion = null
async function getWaVersion() {
  const { fetchLatestWaWebVersion, fetchLatestBaileysVersion } = await getBaileys()
  try {
    const r = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10000) })
    if (r.isLatest) return (lastGoodVersion = r.version)
  } catch {}
  if (lastGoodVersion) return lastGoodVersion
  console.warn('[WhatsApp] Could not read the current WhatsApp Web version, linking may fail')
  return (await fetchLatestBaileysVersion()).version
}

// Reconnecting never gives up while the device exists: waits grow from 5 seconds to 5 minutes
const retries = new Map() // deviceKey -> { tries, timer }
const retryDelay = (tries) => Math.min(5000 * 2 ** tries, 5 * 60 * 1000)

function stopRetry(deviceId) {
  clearTimeout(retries.get(deviceKey(deviceId))?.timer)
  retries.delete(deviceKey(deviceId))
}

function retryLater(deviceId) {
  const key = deviceKey(deviceId)
  const r = retries.get(key) || { tries: 0 }
  clearTimeout(r.timer)
  r.timer = setTimeout(() => {
    let exists = false
    try { exists = !!getDb().prepare('SELECT 1 FROM devices WHERE id = ?').get(deviceId) } catch {}
    if (!exists) return retries.delete(key) // deleted meanwhile
    connectDevice(deviceId).catch((e) => {
      console.error(`[WhatsApp] Device ${deviceId} could not reconnect: ${e.message}`)
      retryLater(deviceId)
    })
  }, retryDelay(r.tries++))
  retries.set(key, r)
}

// Connect, and keep trying if that fails
function keepConnecting(deviceId) {
  return connectDevice(deviceId).catch((e) => {
    console.error(`[WhatsApp] Device ${deviceId} could not connect: ${e.message}`)
    retryLater(deviceId)
  })
}

// Connect (or reconnect) a device by ID
async function connectDevice(deviceId) {
  const {
    default: makeWASocket,
    DisconnectReason,
    useMultiFileAuthState,
  } = await getBaileys()
  const { Boom } = await getBoom()
  const pino = require('pino')

  const sessionsDir = getSessionsDir(deviceId)
  const { state, saveCreds } = await useMultiFileAuthState(sessionsDir)
  const version = await getWaVersion()

  const socket = makeWASocket({
    version,
    auth: state,
    printQRInTerminal: false,
    logger: pino({ level: 'warn' }),
    browser: ['WAMarketer Pro', 'Chrome', '120.0.0'],
    connectTimeoutMs: 60000,
    keepAliveIntervalMs: 25000,
  })

  sessions.set(deviceKey(deviceId), { socket, status: 'connecting' })

  socket.ev.on('connection.update', bindWorkspace(async (update) => {
    const { connection, lastDisconnect, qr } = update
    const db = getDb()

    if (qr) {
      try {
        const qrDataUrl = await QRCode.toDataURL(qr)
        qrCodes.set(deviceKey(deviceId), qrDataUrl)
        broadcastEvent('qr', { deviceId, qr: qrDataUrl })
      } catch (e) {
        console.error('QR gen error:', e.message)
      }
    }

    if (connection === 'close') {
      const err = lastDisconnect?.error
      const code = err instanceof Boom ? err.output.statusCode : 0
      const shouldReconnect = code !== DisconnectReason.loggedOut
      console.warn(`[WhatsApp] Device ${deviceId} closed: ${code || ''} ${err?.message || ''}`)

      const sess = sessions.get(deviceKey(deviceId))
      if (sess) sess.status = 'disconnected'

      try {
        db.prepare('UPDATE devices SET status = ? WHERE id = ?').run('disconnected', deviceId)
      } catch {}

      broadcastEvent('device_status', { deviceId, status: 'disconnected' })

      if (shouldReconnect) {
        // Device was deleted or replaced by a newer connection — let this one die
        if (sess?.socket !== socket) return
        retryLater(deviceId)
      } else {
        stopRetry(deviceId)
        sessions.delete(deviceKey(deviceId))
        // Remove session files on logout
        try { fs.rmSync(sessionsDir, { recursive: true, force: true }) } catch {}
      }
    } else if (connection === 'open') {
      if (retries.has(deviceKey(deviceId))) console.log(`[WhatsApp] Device ${deviceId} reconnected`)
      stopRetry(deviceId)
      qrCodes.delete(deviceKey(deviceId))
      const sess = sessions.get(deviceKey(deviceId))
      if (sess) sess.status = 'connected'

      const phoneNumber = socket.user?.id?.split('@')[0]?.split(':')[0] || ''
      try {
        db.prepare('UPDATE devices SET status = ?, phone_number = ? WHERE id = ?')
          .run('connected', phoneNumber, deviceId)
      } catch {}

      broadcastEvent('device_status', { deviceId, status: 'connected', phone: phoneNumber })
    }
  }))

  socket.ev.on('creds.update', saveCreds)

  // Delivered / read ticks on what we sent (matched by message id, so @lid chats work too)
  socket.ev.on('messages.update', bindWorkspace(async (updates) => {
    try { onMessagesUpdate(getDb(), updates) } catch (e) { console.error('[Receipts]', e.message) }
  }))
  socket.ev.on('message-receipt.update', bindWorkspace(async (receipts) => {
    try { onReceiptUpdate(getDb(), receipts) } catch (e) { console.error('[Receipts]', e.message) }
  }))

  socket.ev.on('messages.upsert', bindWorkspace(async ({ messages, type }) => {
    if (type !== 'notify') return
    const db = getDb()

    for (const msg of messages) {
      if (msg.key.fromMe) continue

      const jid = msg.key.remoteJid || ''
      const isGroup = jid.endsWith('@g.us')
      if (isGroup) continue // skip group messages for now

      let { phone: fromNumber, isPhone } = senderPhone(msg.key)
      if (!fromNumber) continue
      // A hidden number (@lid) we messaged before: a receipt told us which number it is
      if (!isPhone) {
        const known = phoneForLid(db, fromNumber)
        if (known) { fromNumber = known; isPhone = true }
      }

      const pushName = msg.pushName || ''
      const messageText =
        msg.message?.conversation ||
        msg.message?.extendedTextMessage?.text ||
        msg.message?.imageMessage?.caption ||
        msg.message?.videoMessage?.caption ||
        msg.message?.documentMessage?.caption ||
        ''

      // Persist incoming message and detect campaign replies
      let replyCampaignId = null
      try {
        replyCampaignId = isPhone ? lastCampaignFor(db, fromNumber) : null

        db.prepare(
          'INSERT INTO received_messages (device_id, from_number, from_name, message_text, campaign_id, wa_message_id) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(deviceId, fromNumber, pushName, messageText, replyCampaignId, msg.key.id || null)

        if (replyCampaignId) {
          db.prepare('UPDATE campaigns SET replied_count = replied_count + 1 WHERE id = ?')
            .run(replyCampaignId)
        }
      } catch (e) {
        console.error('[IncomingMsg] Reply detection error:', e.message)
      }

      broadcastEvent('new_message', {
        deviceId,
        from: fromNumber,
        name: pushName,
        text: messageText,
        time: new Date().toISOString(),
        campaignId: replyCampaignId,
      })

      if (replyCampaignId) {
        broadcastEvent('campaign_reply', { campaignId: replyCampaignId, phone: fromNumber })
      }

      // Auto-unsubscribe on STOP — before anything else is sent to them
      const wantsOut = OPT_OUT.test(messageText)
      if (wantsOut) {
        try {
          if (isPhone) optOut(db, fromNumber)
          else console.warn('[OptOut] WhatsApp hid the number of someone who replied STOP; unsubscribe them by hand in Contacts')
        } catch (e) {
          console.error('[OptOut] Failed:', e.message)
        }
      }

      // Welcome message for first-time senders
      const isKnown = db.prepare('SELECT id FROM known_contacts WHERE phone_number = ?').get(fromNumber)
      if (!isKnown) {
        try {
          db.prepare('INSERT OR IGNORE INTO known_contacts (phone_number) VALUES (?)').run(fromNumber)
        } catch {}
        const welcome = db.prepare('SELECT * FROM welcome_messages WHERE is_active = 1 ORDER BY id DESC LIMIT 1').get()
        if (welcome && !wantsOut) {
          replyAfterTyping(deviceId, jid, welcome.message_text, () =>
            sendTextMessage(deviceId, jid, welcome.message_text), fromNumber)
        }
      }

      // Auto-reply rules (with per-contact cooldown to prevent reply loops)
      try {
        const cooldownKey = `${deviceKey(deviceId)}:${jid}`
        const lastReplied = autoReplyCooldown.get(cooldownKey) || 0
        if (Date.now() - lastReplied >= AUTO_REPLY_COOLDOWN_MS) {
          const rules = db.prepare('SELECT * FROM autoreply_rules WHERE is_active = 1').all()
          for (const rule of rules) {
            const text = messageText.toLowerCase()
            const kw = rule.keyword.toLowerCase()
            const matches =
              rule.match_type === 'exact'    ? text.trim() === kw :
              rule.match_type === 'starts'   ? text.startsWith(kw) :
              text.includes(kw)

            if (matches) {
              autoReplyCooldown.set(cooldownKey, Date.now())
              replyAfterTyping(deviceId, jid, rule.reply_message, () => {
                if (rule.media_path) {
                  const ext = path.extname(rule.media_path).toLowerCase()
                  const mediaType = ['.jpg','.jpeg','.png','.gif','.webp'].includes(ext) ? 'image'
                    : ['.mp4','.mov','.avi'].includes(ext) ? 'video' : 'document'
                  return sendMediaMessage(deviceId, jid, rule.media_path, rule.reply_message, mediaType)
                }
                return sendTextMessage(deviceId, jid, rule.reply_message)
              }, fromNumber)
              break
            }
          }
        }
      } catch {}
    }
  }))

  return socket
}

async function disconnectDevice(deviceId) {
  stopRetry(deviceId)
  const sess = sessions.get(deviceKey(deviceId))
  if (sess?.socket) {
    try {
      await Promise.race([
        sess.socket.logout(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('logout timeout')), 5000)),
      ])
    } catch {}
    sessions.delete(deviceKey(deviceId))
  }
}

// Auto replies only (the person wrote to us first): show "typing…" for as long as the reply
// would reasonably take, instead of answering instantly.
async function replyAfterTyping(deviceId, jid, text, send, phone) {
  try {
    const socket = sessions.get(deviceKey(deviceId))?.socket
    const typing = getDb().prepare("SELECT value FROM settings WHERE key = 'reply_typing'").get()?.value !== '0'
    if (!typing) {
      await new Promise((r) => setTimeout(r, 1500))
    } else {
      await new Promise((r) => setTimeout(r, 1000 + Math.random() * 1500))
      try { await socket?.sendPresenceUpdate('composing', jid) } catch {}
      await new Promise((r) => setTimeout(r, Math.min(8000, 1500 + String(text || '').length * 40)))
      try { await socket?.sendPresenceUpdate('paused', jid) } catch {}
    }
    await send()
    recordSent(getDb(), deviceId, phone, text)
  } catch (e) {
    console.error('[AutoReply] Failed:', e.message)
  }
}

async function sendTextMessage(deviceId, jid, text) {
  const sess = sessions.get(deviceKey(deviceId))
  if (!sess?.socket) throw new Error('Device not connected')
  if (sess.status !== 'connected') throw new Error('Device not ready')
  const result = await sess.socket.sendMessage(jid, { text })
  if (!result?.key?.id) throw new Error('WhatsApp did not confirm the message — session may be unstable')
  return result
}

async function sendMediaMessage(deviceId, jid, mediaPath, caption, mediaType) {
  const sess = sessions.get(deviceKey(deviceId))
  if (!sess?.socket) throw new Error('Device not connected')

  const absPath = resolveMediaPath(mediaPath)

  if (!fs.existsSync(absPath)) throw new Error(`Media file not found: ${absPath}`)
  if (sess.status !== 'connected') throw new Error('Device not ready')

  let content = {}
  if (mediaType === 'image') {
    content = { image: { url: absPath }, caption }
  } else if (mediaType === 'video') {
    content = { video: { url: absPath }, caption }
  } else {
    content = {
      document: { url: absPath },
      mimetype: 'application/octet-stream',
      fileName: path.basename(absPath),
      caption,
    }
  }

  const result = await sess.socket.sendMessage(jid, content)
  if (!result?.key?.id) throw new Error('WhatsApp did not confirm the message — session may be unstable')
  return result
}

function getDeviceStatus(deviceId) {
  return sessions.get(deviceKey(deviceId))?.status || 'disconnected'
}

function getQRCode(deviceId) {
  return qrCodes.get(deviceKey(deviceId)) || null
}

async function getGroups(deviceId) {
  const sess = sessions.get(deviceKey(deviceId))
  if (!sess?.socket) throw new Error('Device not connected')
  const raw = await sess.socket.groupFetchAllParticipating()
  return Object.entries(raw).map(([id, g]) => ({
    id,
    subject: g.subject,
    participantCount: g.participants?.length || 0,
    desc: g.desc || '',
  }))
}

async function getGroupMembers(deviceId, groupId) {
  const sess = sessions.get(deviceKey(deviceId))
  if (!sess?.socket) throw new Error('Device not connected')
  const meta = await sess.socket.groupMetadata(groupId)
  // Baileys 7: p.id may be a private id (…@lid); the number is then in p.phoneNumber, if shared.
  // Members whose number WhatsApp hides are left out: their id is not a phone number.
  return meta.participants
    .map((p) => {
      const pn = [p.id, p.phoneNumber].find((j) => String(j || '').endsWith('@s.whatsapp.net'))
      return pn ? { jid: pn, phone: pn.split('@')[0].split(':')[0], admin: p.admin || null } : null
    })
    .filter(Boolean)
}

async function checkWhatsAppNumber(deviceId, phoneNumber) {
  const sess = sessions.get(deviceKey(deviceId))
  if (!sess?.socket) throw new Error('Device not connected')
  const clean = normalizePhone(phoneNumber)
  const [result] = await sess.socket.onWhatsApp(clean + '@s.whatsapp.net')
  return result?.exists || false
}

// Send a message with up to 3 quick-reply / URL / call buttons.
// buttons: [{ type: 'QUICK_REPLY'|'URL'|'PHONE', text: '...', value: '...' }, ...]
// Try order:
//   1. interactiveMessage / nativeFlowMessage  (modern WA Business format, actual button chips)
//   2. templateButtons / HydratedTemplateMessage (older WA Business format)
//   3. Plain text numbered list + media          (universal fallback)
async function sendButtonMessage(deviceId, jid, text, buttons, mediaPath, mediaType) {
  const sess = sessions.get(deviceKey(deviceId))
  if (!sess?.socket) throw new Error('Device not connected')
  if (sess.status !== 'connected') throw new Error('Device not ready')

  const btns = buttons.slice(0, 3)
  const { generateWAMessageFromContent, proto, prepareWAMessageMedia } = await getBaileys()

  // Helper — normalise button value across url/phone/value field names
  const btnVal = (b) => b.value || b.url || b.phone || ''

  // ── Attempt 1: interactiveMessage + nativeFlowMessage ──────────────────────
  try {
    const nativeButtons = btns.map((b, i) => {
      const val = btnVal(b)
      if (b.type === 'URL' && val) {
        return { name: 'cta_url', buttonParamsJson: JSON.stringify({ display_text: b.text, url: val, merchant_url: val }) }
      }
      if (b.type === 'PHONE' && val) {
        return { name: 'cta_call', buttonParamsJson: JSON.stringify({ display_text: b.text, phone_number: val }) }
      }
      return { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: b.text, id: `btn_${i + 1}` }) }
    })

    let header = proto.Message.InteractiveMessage.Header.fromObject({ title: '', subtitle: '', hasMediaAttachment: false })

    if (mediaPath && mediaType === 'image') {
      const absPath = resolveMediaPath(mediaPath)
      if (absPath && fs.existsSync(absPath)) {
        const prepared = await prepareWAMessageMedia(
          { image: fs.readFileSync(absPath) },
          { upload: sess.socket.waUploadToServer },
        )
        header = proto.Message.InteractiveMessage.Header.fromObject({
          imageMessage: prepared.imageMessage,
          hasMediaAttachment: true,
        })
      }
    }

    const interactiveContent = {
      interactiveMessage: proto.Message.InteractiveMessage.fromObject({
        body:   proto.Message.InteractiveMessage.Body.fromObject({ text }),
        footer: proto.Message.InteractiveMessage.Footer.fromObject({ text: '' }),
        header,
        nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.fromObject({
          buttons: nativeButtons,
          messageVersion: 1,
        }),
      }),
    }

    const userJid = sess.socket.user?.id
    if (!userJid) throw new Error('Socket user not ready')
    const msg = generateWAMessageFromContent(jid, interactiveContent, { userJid })
    await sess.socket.relayMessage(jid, msg.message, { messageId: msg.key.id })
    return msg
  } catch (_e1) {
    // ── Attempt 2: templateButtons (HydratedTemplateMessage) ─────────────────
    try {
      const templateButtons = btns.map((b, i) => {
        const val = btnVal(b)
        if (b.type === 'URL' && val) return { index: i + 1, urlButton: { displayText: b.text, url: val } }
        if (b.type === 'PHONE' && val) return { index: i + 1, callButton: { displayText: b.text, phoneNumber: val } }
        return { index: i + 1, quickReplyButton: { displayText: b.text, id: `btn_${i + 1}` } }
      })

      let content
      if (mediaPath && mediaType === 'image') {
        const absPath = resolveMediaPath(mediaPath)
        if (absPath && fs.existsSync(absPath)) {
          content = { image: { url: absPath }, caption: text, templateButtons }
        }
      }
      if (!content) content = { text, templateButtons }

      const result = await sess.socket.sendMessage(jid, content)
      if (!result?.key?.id) throw new Error('No confirmation')
      return result
    } catch (_e2) {
      // ── Attempt 3: plain text numbered list + media (always works) ────────
      const lines = btns.map((b, i) => {
        const val = btnVal(b)
        if (b.type === 'URL' && val) return `${i + 1}. ${b.text}\n   ${val}`
        if (b.type === 'PHONE' && val) return `${i + 1}. ${b.text}: ${val}`
        return `${i + 1}. ${b.text}`
      })
      const fallbackText = text + '\n\n' + lines.join('\n')

      if (mediaPath) {
        const absPath = resolveMediaPath(mediaPath)
        if (absPath && fs.existsSync(absPath)) {
          const mediaKey = mediaType === 'image' ? 'image' : mediaType === 'video' ? 'video' : 'document'
          const result = await sess.socket.sendMessage(jid, {
            [mediaKey]: { url: absPath },
            caption: fallbackText,
            ...(mediaKey === 'document' ? { fileName: path.basename(absPath), mimetype: 'application/octet-stream' } : {}),
          })
          if (!result?.key?.id) throw new Error('WhatsApp did not confirm the message')
          return result
        }
      }

      const result = await sess.socket.sendMessage(jid, { text: fallbackText })
      if (!result?.key?.id) throw new Error('WhatsApp did not confirm the message')
      return result
    }
  }
}

module.exports = {
  connectDevice,
  keepConnecting,
  retryDelay,
  disconnectDevice,
  sendTextMessage,
  sendMediaMessage,
  sendButtonMessage,
  getDeviceStatus,
  getQRCode,
  getGroups,
  getGroupMembers,
  checkWhatsAppNumber,
  addSSEClient,
  broadcastEvent,
  sessions,
}
