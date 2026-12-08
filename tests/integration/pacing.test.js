/**
 * Sending pace: breaks, sending hours, daily limit, offline/failure pauses, opt-out, restart recovery.
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_pace_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

jest.mock('../../src/backend/whatsapp', () => ({
  sendTextMessage: jest.fn(), sendMediaMessage: jest.fn(), sendButtonMessage: jest.fn(),
  getDeviceStatus: jest.fn(), broadcastEvent: jest.fn(), checkWhatsAppNumber: jest.fn(),
}))
jest.mock('node-cron', () => ({ schedule: jest.fn() }))

const express = require('express')
const request = require('supertest')
const cron = require('node-cron')
const wa = require('../../src/backend/whatsapp')
const { getDb } = require('../../src/backend/database')
const P = require('../../src/backend/pacing')
const { runCampaign, pauseCampaign, initScheduler } = require('../../src/backend/scheduler')

const db = getDb()
const set = (o) => { for (const [k, v] of Object.entries(o)) db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(k, String(v)) }
const deviceId = Number(db.prepare("INSERT INTO devices (name) VALUES ('D')").run().lastInsertRowid)
const templateId = Number(db.prepare("INSERT INTO templates (name, message_text) VALUES ('T', 'Hi')").run().lastInsertRowid)
const get = (id) => db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id)
const count = (id, status) => db.prepare('SELECT COUNT(*) n FROM messages WHERE campaign_id = ? AND status = ?').get(id, status).n

let seq = 0
function campaign(n) {
  const id = Number(db.prepare("INSERT INTO campaigns (name, template_id, device_id, status, total_contacts) VALUES ('C', ?, ?, 'draft', ?)").run(templateId, deviceId, n).lastInsertRowid)
  const phones = []
  for (let i = 0; i < n; i++) {
    const phone = String(910000000000 + ++seq)
    phones.push(phone)
    db.prepare("INSERT INTO messages (campaign_id, device_id, phone_number, status) VALUES (?, ?, ?, 'pending')").run(id, deviceId, phone)
  }
  return { id, phones }
}
async function finish(promise) {
  let done = false
  promise.finally(() => { done = true })
  while (!done) await jest.advanceTimersByTimeAsync(1000)
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] })
  jest.clearAllMocks()
  wa.sendTextMessage.mockResolvedValue({})
  wa.getDeviceStatus.mockReturnValue('connected')
  db.exec('DELETE FROM messages')
  set({ default_delay_min: 1, default_delay_max: 2, break_every: 0, break_min_minutes: 3, break_max_minutes: 5,
    daily_limit: 0, send_hours_enabled: 0, send_hours_start: '09:00', send_hours_end: '20:00', send_timezone: 'Asia/Kolkata', auto_retry: 0 })
})
afterEach(() => jest.useRealTimers())
afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })

describe('settings', () => {
  test('bad values are clamped and swapped ranges fixed', () => {
    set({ default_delay_min: 30, default_delay_max: 5, break_every: -4, daily_limit: 'abc', send_timezone: 'Not/AZone', send_hours_start: '99:99' })
    const p = P.loadPacing(db)
    expect([p.delayMin, p.delayMax, p.breakEvery, p.dailyLimit, p.timezone, p.hoursStart]).toEqual([5, 30, 0, 50, 'UTC', 540])
    set({ default_delay_min: 0, default_delay_max: 0 })
    expect(P.loadPacing(db).delayMin).toBe(1)
  })

  test('delays and breaks stay in range and vary', () => {
    const p = { delayMin: 8, delayMax: 25, breakMin: 3, breakMax: 8, breakEvery: 25 }
    const d = Array.from({ length: 200 }, () => P.nextDelayMs(p))
    expect(Math.min(...d)).toBeGreaterThanOrEqual(8000)
    expect(Math.max(...d)).toBeLessThanOrEqual(25000)
    expect(new Set(d).size).toBeGreaterThan(100)
    expect(P.nextBreakAfter({ breakEvery: 0 })).toBe(Infinity)
  })

  test('sending hours use the user timezone', () => {
    set({ send_hours_enabled: 1 })
    const p = P.loadPacing(db)
    expect(P.isWithinHours(p, new Date('2026-01-05T03:29:00Z'))).toBe(false) // 08:59 IST
    expect(P.isWithinHours(p, new Date('2026-01-05T03:30:00Z'))).toBe(true)  // 09:00 IST
    expect(P.isWithinHours(p, new Date('2026-01-05T14:30:00Z'))).toBe(false) // 20:00 IST
    expect(P.nextOpening(p, new Date('2026-01-05T16:00:30Z')).toISOString()).toBe('2026-01-06T03:30:00.000Z')
    const night = { ...p, hoursStart: 22 * 60, hoursEnd: 2 * 60 }
    expect(P.isWithinHours(night, new Date('2026-01-05T19:00:00Z'))).toBe(true) // 00:30 IST
  })

  test.each(['STOP', ' stop. ', 'Unsubscribe', 'opt out'])('"%s" opts out', (t) => expect(P.OPT_OUT.test(t)).toBe(true))
  test.each(['stop by tomorrow', 'do not stop'])('"%s" does not', (t) => expect(P.OPT_OUT.test(t)).toBe(false))
})

describe('campaigns', () => {
  test('takes a break and then finishes', async () => {
    set({ break_every: 2 })
    const { id } = campaign(6)
    const start = Date.now()
    await finish(runCampaign(id))
    expect(get(id).status).toBe('completed')
    expect(count(id, 'sent')).toBe(6)
    expect(Date.now() - start).toBeGreaterThan(3 * 60000)
    expect(wa.broadcastEvent).toHaveBeenCalledWith('campaign_status', expect.objectContaining({ reason: 'break' }))
  })

  test('outside hours: waits, sends nothing, resumes by itself', async () => {
    jest.setSystemTime(new Date('2026-01-05T16:00:00Z')) // 21:30 IST
    set({ send_hours_enabled: 1 })
    const { id } = campaign(2)
    await finish(runCampaign(id))
    expect(get(id)).toMatchObject({ status: 'paused', pause_reason: 'hours', limit_resume_at: '2026-01-06T03:30:00.000Z' })
    expect(wa.sendTextMessage).not.toHaveBeenCalled()

    initScheduler()
    const tick = cron.schedule.mock.calls[0][1]
    tick()
    expect(wa.sendTextMessage).not.toHaveBeenCalled()
    jest.setSystemTime(new Date('2026-01-06T03:31:00Z'))
    tick()
    for (let i = 0; i < 20; i++) await jest.advanceTimersByTimeAsync(1000)
    expect(get(id)).toMatchObject({ status: 'completed', pause_reason: null, limit_resume_at: null })
  })

  test('stops at the daily limit; a device limit wins over the general one', async () => {
    set({ daily_limit: 2 })
    const a = campaign(4)
    await finish(runCampaign(a.id))
    expect(get(a.id)).toMatchObject({ status: 'paused', pause_reason: 'daily_limit' })
    expect(count(a.id, 'sent')).toBe(2)
    expect(count(a.id, 'pending')).toBe(2)
    const hours = (new Date(get(a.id).limit_resume_at) - Date.now()) / 3600000
    expect(hours).toBeGreaterThan(0)
    db.prepare('UPDATE devices SET daily_limit = 3 WHERE id = ?').run(deviceId)
    await finish(runCampaign(a.id))
    expect(count(a.id, 'sent')).toBe(3)
    db.prepare('UPDATE devices SET daily_limit = 0 WHERE id = ?').run(deviceId)
  })

  test('phone offline keeps messages pending', async () => {
    const { id } = campaign(3)
    wa.sendTextMessage.mockImplementation(async () => { wa.getDeviceStatus.mockReturnValue('disconnected') })
    await finish(runCampaign(id))
    expect(get(id)).toMatchObject({ status: 'paused', pause_reason: 'offline' })
    expect([count(id, 'sent'), count(id, 'pending'), count(id, 'failed')]).toEqual([1, 2, 0])
  })

  test('stops after 5 failures in a row and waits for the user', async () => {
    const { id } = campaign(10)
    wa.sendTextMessage.mockRejectedValue(new Error('boom'))
    await finish(runCampaign(id))
    expect(get(id)).toMatchObject({ status: 'paused', pause_reason: 'failures', limit_resume_at: null })
    expect([count(id, 'failed'), count(id, 'pending')]).toEqual([5, 5])
  })

  test('numbers without WhatsApp ("bad-request") are skipped, not counted as failures', async () => {
    const { id } = campaign(8)
    wa.sendTextMessage.mockImplementation(async (d, jid) => {
      if (/[0-5]@/.test(jid)) throw new Error('bad-request')
      return {}
    })
    wa.checkWhatsAppNumber.mockResolvedValue(false)
    await finish(runCampaign(id))
    expect(get(id).status).toBe('completed')
    expect(count(id, 'failed')).toBe(0)
    expect(count(id, 'not_whatsapp') + count(id, 'sent')).toBe(8)
  })

  test('"bad-request" for a number that is on WhatsApp still counts as a failure', async () => {
    const { id } = campaign(6)
    wa.sendTextMessage.mockRejectedValue(new Error('bad-request'))
    wa.checkWhatsAppNumber.mockResolvedValue(true)
    await finish(runCampaign(id))
    expect(get(id)).toMatchObject({ status: 'paused', pause_reason: 'failures' })
  })

  test('retry that succeeds counts as sent', async () => {
    set({ auto_retry: 1 })
    const { id } = campaign(1)
    wa.sendTextMessage.mockRejectedValueOnce(new Error('boom'))
    await finish(runCampaign(id))
    expect(get(id)).toMatchObject({ status: 'completed', sent_count: 1, failed_count: 0 })
  })

  test('someone who replies STOP mid-campaign is skipped', async () => {
    const { id, phones } = campaign(2)
    wa.sendTextMessage.mockImplementation(async () => {
      db.prepare('INSERT INTO contacts (phone_number, is_subscribed) VALUES (?, 0)').run(phones[1])
    })
    await finish(runCampaign(id))
    expect(wa.sendTextMessage).toHaveBeenCalledTimes(1)
    expect(count(id, 'cancelled')).toBe(1)
  })

  test('a manual pause is never resumed automatically', () => {
    const { id } = campaign(1)
    db.prepare("UPDATE campaigns SET status='paused', pause_reason='offline', limit_resume_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(id)
    pauseCampaign(id)
    expect(get(id)).toMatchObject({ status: 'paused', pause_reason: null, limit_resume_at: null })
  })

  test('a campaign cut off by a restart continues', () => {
    const { id } = campaign(1)
    db.prepare("UPDATE campaigns SET status='running' WHERE id=?").run(id)
    initScheduler()
    expect(get(id)).toMatchObject({ status: 'paused', pause_reason: 'restart' })
    expect(get(id).limit_resume_at).toBeTruthy()
  })
})

describe('Send Message page', () => {
  const app = express().use(express.json())
  app.use('/', require('../../src/backend/routes/messages'))
  const send = (phones) => request(app).post('/send-bulk').send({ device_id: deviceId, phone_numbers: phones, message_text: 'x', delay_min: 0, delay_max: 0 })
  const complete = () => wa.broadcastEvent.mock.calls.find(([t]) => t === 'send_complete')?.[1]
  const settle = async () => { for (let i = 0; i < 60 && !complete(); i++) await new Promise((r) => setTimeout(r, 200)); return complete() }

  beforeEach(() => jest.useRealTimers())

  test('is refused outside hours and over the daily limit', async () => {
    set({ send_hours_enabled: 1, send_hours_start: '00:00', send_hours_end: '00:01', send_timezone: 'UTC' })
    const r = await send(['911111111111'])
    if (new Date().getUTCHours() + new Date().getUTCMinutes() > 0) expect(r.status).toBe(400)
    set({ send_hours_enabled: 0, daily_limit: 1 })
    db.prepare("INSERT INTO messages (device_id, phone_number, status, sent_at) VALUES (?, '1', 'sent', CURRENT_TIMESTAMP)").run(deviceId)
    expect((await send(['911111111111'])).status).toBe(400)
  })

  test('single messages and inbox replies count toward the daily limit', async () => {
    set({ daily_limit: 2 })
    const single = () => request(app).post('/send').send({ device_id: deviceId, phone_number: '915555555555', message_text: 'x' })
    expect((await single()).status).toBe(200)
    expect((await request(app).post('/reply').send({ device_id: deviceId, to_number: '915555555555', message_text: 'x' })).status).toBe(200)
    expect((await single()).status).toBe(400)
    // Answering someone who wrote to you is never blocked
    expect((await request(app).post('/reply').send({ device_id: deviceId, to_number: '915555555555', message_text: 'x' })).status).toBe(200)
  })

  test('skips unsubscribed people and stops at the daily limit', async () => {
    db.prepare("INSERT INTO contacts (phone_number, is_subscribed) VALUES ('912222222222', 0)").run()
    set({ daily_limit: 1 })
    expect((await send(['912222222222', '913333333333', '914444444444'])).status).toBe(200)
    expect(await settle()).toMatchObject({ sent: 1, failed: 1, remaining: 1, stopReason: 'Daily limit reached' })
    expect(wa.sendTextMessage).toHaveBeenCalledTimes(1)
  })
})
