const cron = require('node-cron')
const { getDb, getMainDb } = require('./database')
const {
  MAX_CONSECUTIVE_FAILURES, loadPacing, nextDelayMs, nextBreakMs, nextBreakAfter,
  isWithinHours, nextOpening, dailyLimitResumeAt, withSchedule, scheduleResumeAt, campaignLimitResumeAt,
} = require('./pacing')
const { normalizePhone, isUnsubscribed } = require('./phone')
const { isMultiUser, runInWorkspace, scopedKey } = require('./workspace')
const {
  sendTextMessage,
  sendMediaMessage,
  sendButtonMessage,
  getDeviceStatus,
  checkWhatsAppNumber,
  broadcastEvent,
} = require('./whatsapp')

// campaignId -> { paused: bool, cancelled: bool }
const activeCampaigns = new Map()

// Per-device queue: deviceId -> [campaignId, ...]
const deviceQueues  = new Map()
// deviceId -> true while a campaign is executing on that device
const deviceRunning = new Map()

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Wait that ends early when the campaign is cancelled
async function waitWhileActive(campaignId, ms) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (activeCampaigns.get(scopedKey(campaignId))?.cancelled) return
    await sleep(Math.min(1000, Math.max(1, until - Date.now())))
  }
}

// Pause by itself. With resumeAt the cron job continues it; without, the user must resume.
function autoPause(campaignId, reason, resumeAt) {
  const at = resumeAt ? resumeAt.toISOString() : null
  getDb().prepare("UPDATE campaigns SET status = 'paused', pause_reason = ?, limit_resume_at = ? WHERE id = ?").run(reason, at, campaignId)
  activeCampaigns.delete(scopedKey(campaignId))
  broadcastEvent('campaign_status', { campaignId, status: 'paused', reason, resumeAt: at })
  console.log(`[Scheduler] Campaign ${campaignId} paused (${reason})${at ? ' until ' + at : ''}`)
}

function processVariables(text, contact) {
  if (!text) return ''
  return text
    .replace(/\{name\}/gi, contact.name || '')
    .replace(/\{phone\}/gi, contact.phone_number || '')
    .replace(/\{email\}/gi, contact.email || '')
    .replace(/\{group\}/gi, contact.group_tag || '')
    .replace(/\{city\}/gi, contact.city || '')
    .replace(/\{custom\}/gi, contact.custom || '')
}

// The campaign's phone, or null. A RevenueOS campaign whose phone was removed moves to the
// account's one connected phone; any other campaign keeps the phone the user chose.
function assignDevice(db, campaign) {
  if (campaign.device_id && db.prepare('SELECT 1 FROM devices WHERE id = ?').get(campaign.device_id)) return campaign.device_id
  if (!campaign.external_ref) return null
  const connected = db.prepare('SELECT id FROM devices').all().filter((d) => getDeviceStatus(d.id) === 'connected')
  if (connected.length !== 1) return null
  const id = connected[0].id
  db.prepare('UPDATE campaigns SET device_id = ? WHERE id = ?').run(id, campaign.id)
  db.prepare("UPDATE messages SET device_id = ? WHERE campaign_id = ? AND status = 'pending'").run(id, campaign.id)
  console.log(`[Scheduler] Campaign ${campaign.id} had no phone, now uses device ${id}`)
  return id
}

// Public entry point — queues by device so only one campaign runs per device at a time
async function runCampaign(campaignId) {
  const db = getDb()
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId)
  if (!campaign) return
  if (['completed', 'cancelled'].includes(campaign.status)) return
  if (activeCampaigns.has(scopedKey(campaignId))) return

  const deviceId = assignDevice(db, campaign)
  // No phone: RevenueOS campaigns look again shortly (one may get linked), others wait for the user
  if (!deviceId) return autoPause(campaignId, 'no_device', campaign.external_ref ? new Date(Date.now() + 2 * 60 * 1000) : null)

  if (deviceRunning.get(scopedKey(deviceId))) {
    // Device busy — add to queue if not already there
    const q = deviceQueues.get(scopedKey(deviceId)) || []
    if (!q.includes(campaignId)) {
      q.push(campaignId)
      deviceQueues.set(scopedKey(deviceId), q)
      broadcastEvent('campaign_queued', { campaignId, deviceId, position: q.length })
    }
    return
  }

  deviceRunning.set(scopedKey(deviceId), true)
  try {
    await _executeCampaign(campaignId)
  } finally {
    deviceRunning.set(scopedKey(deviceId), false)
    // Start next queued campaign on this device, if any
    const q = deviceQueues.get(scopedKey(deviceId)) || []
    const next = q.shift()
    deviceQueues.set(scopedKey(deviceId), q)
    if (next) runCampaign(next).catch(console.error)
  }
}

async function _executeCampaign(campaignId) {
  const db = getDb()
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId)
  if (!campaign) return
  if (['completed', 'cancelled'].includes(campaign.status)) return
  if (activeCampaigns.has(scopedKey(campaignId))) return

  // API campaigns carry their own finished text per message
  const isApi = !!campaign.external_ref
  const schedule = campaign.schedule_json ? JSON.parse(campaign.schedule_json) : null
  const template = isApi ? {} : db.prepare('SELECT * FROM templates WHERE id = ?').get(campaign.template_id)
  if (!template) {
    db.prepare('UPDATE campaigns SET status = ? WHERE id = ?').run('cancelled', campaignId)
    return
  }

  db.prepare("UPDATE campaigns SET status = 'running', pause_reason = NULL, limit_resume_at = NULL WHERE id = ?").run(campaignId)
  broadcastEvent('campaign_status', { campaignId, status: 'running' })
  activeCampaigns.set(scopedKey(campaignId), { paused: false, cancelled: false })

  const pendingMsgs = db
    .prepare(
      `SELECT m.*, c.name, c.group_tag, c.email, c.city, c.custom
       FROM messages m
       LEFT JOIN contacts c ON c.phone_number = m.phone_number
       WHERE m.campaign_id = ? AND m.status = 'pending'
       ORDER BY m.id ASC`
    )
    .all(campaignId)

  const deviceId = campaign.device_id
  let untilBreak = nextBreakAfter(loadPacing(db))
  let failuresInARow = 0

  for (let i = 0; i < pendingMsgs.length; i++) {
    const msg = pendingMsgs[i]
    const isLast = i === pendingMsgs.length - 1
    const pace = withSchedule(loadPacing(db), schedule) // re-read so changes in Settings apply right away
    const ctrl = activeCampaigns.get(scopedKey(campaignId))

    // Cancelled?
    if (ctrl?.cancelled) {
      db.prepare("UPDATE campaigns SET status = 'cancelled' WHERE id = ?").run(campaignId)
      db.prepare(
        "UPDATE messages SET status = 'cancelled' WHERE campaign_id = ? AND status = 'pending'"
      ).run(campaignId)
      broadcastEvent('campaign_status', { campaignId, status: 'cancelled' })
      break
    }

    // Paused — spin-wait
    while (activeCampaigns.get(scopedKey(campaignId))?.paused) {
      await sleep(1000)
      if (activeCampaigns.get(scopedKey(campaignId))?.cancelled) break
    }
    if (activeCampaigns.get(scopedKey(campaignId))?.cancelled) break

    if (!isWithinHours(pace)) return autoPause(campaignId, 'hours', nextOpening(pace))
    const scheduleAt = scheduleResumeAt(schedule)
    if (scheduleAt) return autoPause(campaignId, 'hours', scheduleAt)
    const campaignLimitAt = campaignLimitResumeAt(db, campaignId, schedule)
    if (campaignLimitAt) return autoPause(campaignId, 'daily_limit', campaignLimitAt)
    if (deviceId) {
      const resumeAt = dailyLimitResumeAt(db, deviceId, pace)
      if (resumeAt) return autoPause(campaignId, 'daily_limit', resumeAt)
    }
    // Keep messages pending while the phone is offline instead of failing them all
    if (getDeviceStatus(deviceId) !== 'connected')
      return autoPause(campaignId, 'offline', new Date(Date.now() + 2 * 60 * 1000))

    // Skip unsubscribed
    // (checked live: they may have replied STOP after the campaign started)
    if (isUnsubscribed(db, msg.phone_number)) {
      db.prepare("UPDATE messages SET status = 'cancelled', error_reason = ? WHERE id = ?").run(
        'Contact unsubscribed',
        msg.id
      )
      db.prepare('UPDATE campaigns SET failed_count = failed_count + 1 WHERE id = ?').run(campaignId)
      broadcastEvent('message_sent', { campaignId, messageId: msg.id, status: 'cancelled' })
      continue
    }

    // Validate phone
    const phoneClean = normalizePhone(msg.phone_number)
    if (phoneClean.length < 7) {
      db.prepare("UPDATE messages SET status = 'invalid', error_reason = ? WHERE id = ?").run(
        'Invalid phone number',
        msg.id
      )
      db.prepare('UPDATE campaigns SET failed_count = failed_count + 1 WHERE id = ?').run(campaignId)
      broadcastEvent('message_sent', { campaignId, messageId: msg.id, status: 'invalid' })
      continue
    }

    const jid = `${phoneClean}@s.whatsapp.net`
    const text = isApi ? msg.message_text : processVariables(template.message_text, msg)
    const buttons = (() => {
      try { return template.buttons_json ? JSON.parse(template.buttons_json) : null } catch { return null }
    })()

    const attemptSend = async () => {
      if (buttons?.length) {
        return sendButtonMessage(deviceId, jid, text, buttons, template.media_path, template.media_type)
      } else if (template.media_path) {
        return sendMediaMessage(deviceId, jid, template.media_path, text, template.media_type)
      }
      return sendTextMessage(deviceId, jid, text)
    }

    try {
      const sent = await attemptSend()
      failuresInARow = 0
      // The id lets delivery receipts find this message (receipts.js)
      db.prepare(
        "UPDATE messages SET status = 'sent', sent_at = CURRENT_TIMESTAMP, wa_message_id = ? WHERE id = ?"
      ).run(sent?.key?.id || null, msg.id)
      db.prepare('UPDATE campaigns SET sent_count = sent_count + 1 WHERE id = ?').run(campaignId)
      broadcastEvent('message_sent', { campaignId, messageId: msg.id, phone: phoneClean, status: 'sent' })
    } catch (err) {
      const errText = err.message || 'Unknown error'
      let status = 'failed'
      if (errText.includes('not-authorized') || errText.includes('not registered') || errText.includes('Bad Request')) {
        status = 'not_whatsapp'
      }
      // WhatsApp answers "bad-request" when the number has no WhatsApp. That says nothing about our
      // account, so it must not count toward the stop after repeated failures. Ask WhatsApp to be sure.
      if (status === 'failed' && /bad-request/i.test(errText)) {
        try { if ((await checkWhatsAppNumber(deviceId, phoneClean)) === false) status = 'not_whatsapp' } catch {}
      }

      // Auto-retry once for generic failures
      if (status === 'failed' && pace.autoRetry) {
        await sleep(3000)
        try {
          const sent = await attemptSend()
          db.prepare(
            "UPDATE messages SET status = 'sent', sent_at = CURRENT_TIMESTAMP, wa_message_id = ? WHERE id = ?"
          ).run(sent?.key?.id || null, msg.id)
          db.prepare('UPDATE campaigns SET sent_count = sent_count + 1 WHERE id = ?').run(campaignId)
          broadcastEvent('message_sent', { campaignId, messageId: msg.id, status: 'sent' })
          failuresInARow = 0
          status = 'sent'
        } catch {
          status = 'failed'
        }
      }

      if (status !== 'sent') {

        db.prepare('UPDATE messages SET status = ?, error_reason = ? WHERE id = ?').run(status, errText.slice(0, 200), msg.id)
        db.prepare('UPDATE campaigns SET failed_count = failed_count + 1 WHERE id = ?').run(campaignId)
        broadcastEvent('message_sent', { campaignId, messageId: msg.id, status, error: errText })
        // Repeated failures usually mean WhatsApp is unhappy with the account: stop, don't push on
        if (status === 'failed' && ++failuresInARow >= MAX_CONSECUTIVE_FAILURES && !isLast)
          return autoPause(campaignId, 'failures', null)
      }
    }

    if (isLast) break
    if (--untilBreak <= 0) {
      untilBreak = nextBreakAfter(pace)
      const ms = nextBreakMs(pace)
      broadcastEvent('campaign_status', { campaignId, status: 'running', reason: 'break', resumeAt: new Date(Date.now() + ms).toISOString() })
      await waitWhileActive(campaignId, ms)
    } else {
      await waitWhileActive(campaignId, nextDelayMs(pace))
    }
  }

  // Finalise status
  const ctrl = activeCampaigns.get(scopedKey(campaignId))
  if (!ctrl?.cancelled) {
    const cur = db.prepare('SELECT status FROM campaigns WHERE id = ?').get(campaignId)
    if (cur?.status === 'running') {
      db.prepare("UPDATE campaigns SET status = 'completed' WHERE id = ?").run(campaignId)
      broadcastEvent('campaign_status', { campaignId, status: 'completed' })
    }
  }
  activeCampaigns.delete(scopedKey(campaignId))
}

function pauseCampaign(campaignId) {
  getDb().prepare("UPDATE campaigns SET status = 'paused', pause_reason = NULL, limit_resume_at = NULL WHERE id = ?").run(campaignId)
  broadcastEvent('campaign_status', { campaignId, status: 'paused' })
  const ctrl = activeCampaigns.get(scopedKey(campaignId))
  if (ctrl) ctrl.paused = true
}

function resumeCampaign(campaignId) {
  const ctrl = activeCampaigns.get(scopedKey(campaignId))
  if (ctrl) {
    ctrl.paused = false
    getDb().prepare("UPDATE campaigns SET status = 'running' WHERE id = ?").run(campaignId)
    broadcastEvent('campaign_status', { campaignId, status: 'running' })
  } else {
    // Campaign wasn't running in this process — restart via queue
    runCampaign(campaignId).catch(console.error)
  }
}

function cancelCampaign(campaignId) {
  const db = getDb()
  // Always update DB and broadcast immediately so the UI reflects the change at once
  db.prepare("UPDATE campaigns SET status = 'cancelled' WHERE id = ?").run(campaignId)
  db.prepare("UPDATE messages SET status = 'cancelled' WHERE campaign_id = ? AND status = 'pending'").run(campaignId)
  broadcastEvent('campaign_status', { campaignId, status: 'cancelled' })

  // If campaign is actively running in memory, signal the loop to stop
  const ctrl = activeCampaigns.get(scopedKey(campaignId))
  if (ctrl) ctrl.cancelled = true
}

function initScheduler() {
  // Campaigns still marked running were cut off by a restart: continue them shortly
  const recover = () => getDb().prepare(
    "UPDATE campaigns SET status = 'paused', pause_reason = 'restart', limit_resume_at = ? WHERE status = 'running'"
  ).run(new Date(Date.now() + 60000).toISOString())
  if (!isMultiUser()) recover()
  else for (const { id } of getMainDb().prepare('SELECT id FROM users WHERE is_active = 1').all()) {
    try { runInWorkspace(id, recover) } catch (e) { console.error(`[Scheduler] User ${id}:`, e.message) }
  }

  cron.schedule('* * * * *', () => {
    if (!isMultiUser()) return runDueCampaigns()
    for (const { id } of getMainDb().prepare('SELECT id FROM users WHERE is_active = 1').all()) {
      try { runInWorkspace(id, runDueCampaigns) } catch (e) { console.error(`[Scheduler] User ${id}:`, e.message) }
    }
  })

  console.log('Scheduler initialised')
}

function runDueCampaigns() {
    const db = getDb()
    const now = new Date().toISOString()

    // Start scheduled (draft) campaigns that are due
    const due = db
      .prepare("SELECT * FROM campaigns WHERE status = 'draft' AND scheduled_at IS NOT NULL AND scheduled_at <= ?")
      .all(now)
    for (const c of due) {
      runCampaign(c.id).catch(console.error)
    }

    // Auto-resume campaigns that paused themselves (limit, hours, offline, restart)
    const limitReady = db
      .prepare("SELECT * FROM campaigns WHERE status = 'paused' AND limit_resume_at IS NOT NULL AND limit_resume_at <= ?")
      .all(now)
    for (const c of limitReady) {
      runCampaign(c.id).catch(console.error)
    }
}

module.exports = {
  assignDevice,
  runCampaign,
  pauseCampaign,
  resumeCampaign,
  cancelCampaign,
  initScheduler,
  activeCampaigns,
}
