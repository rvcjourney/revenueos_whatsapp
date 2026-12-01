/**
 * Integration tests for src/backend/scheduler.js
 * Tests the race condition guard, pause/resume/cancel state management.
 * whatsapp.js is mocked so no real WA connections are made.
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_sched_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

// Mock whatsapp.js — scheduler calls sendTextMessage etc.
jest.mock('../../src/backend/whatsapp', () => ({
  sendTextMessage:    jest.fn().mockResolvedValue({ key: { id: 'fakeid' } }),
  sendMediaMessage:   jest.fn().mockResolvedValue({ key: { id: 'fakeid' } }),
  sendButtonMessage:  jest.fn().mockResolvedValue({ key: { id: 'fakeid' } }),
  getDeviceStatus:    jest.fn().mockReturnValue('connected'),
  broadcastEvent:     jest.fn(),
  connectDevice:      jest.fn().mockResolvedValue({}),
  disconnectDevice:   jest.fn().mockResolvedValue({}),
  addSSEClient:       jest.fn().mockReturnValue(() => {}),
  sessions:           new Map(),
}))

const { getDb } = require('../../src/backend/database')
const {
  runCampaign, pauseCampaign, resumeCampaign, cancelCampaign, activeCampaigns,
} = require('../../src/backend/scheduler')

const db = getDb()
let deviceId, templateId

beforeAll(() => {
  const d = db.prepare("INSERT INTO devices (name, status) VALUES ('SchedDev','connected')").run()
  deviceId = d.lastInsertRowid
  const t = db.prepare("INSERT INTO templates (name, message_text) VALUES ('SchedTpl','Hi')").run()
  templateId = t.lastInsertRowid
})

afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })

function seedCampaign(name = 'SeedCamp', contactPhone = null) {
  const phone = contactPhone || `9${Date.now()}`.slice(0, 12)
  db.prepare("INSERT OR IGNORE INTO contacts (phone_number, name) VALUES (?, 'X')").run(phone)
  const c = db.prepare("INSERT INTO campaigns (name, template_id, device_id, status) VALUES (?, ?, ?, 'draft')")
    .run(name, templateId, deviceId)
  const cId = c.lastInsertRowid
  db.prepare("INSERT INTO messages (campaign_id, device_id, phone_number, message_text, status) VALUES (?, ?, ?, 'Hi', 'pending')")
    .run(cId, deviceId, phone)
  db.prepare("UPDATE campaigns SET total_contacts=1 WHERE id=?").run(cId)
  return cId
}

// ─── Race condition guard ─────────────────────────────────────────────────────
describe('runCampaign — race condition guard', () => {
  test('returns immediately if campaign already in activeCampaigns', async () => {
    const cId = seedCampaign('RaceGuard')
    // Manually mark as already running
    activeCampaigns.set(cId, { paused: false, cancelled: false })
    const { sendTextMessage } = require('../../src/backend/whatsapp')
    sendTextMessage.mockClear()
    await runCampaign(cId)
    // sendTextMessage should NOT have been called (guard returned early)
    expect(sendTextMessage).not.toHaveBeenCalled()
    activeCampaigns.delete(cId)
  })

  test('skips campaigns with status "completed"', async () => {
    const cId = seedCampaign('CompletedGuard')
    db.prepare("UPDATE campaigns SET status='completed' WHERE id=?").run(cId)
    const { sendTextMessage } = require('../../src/backend/whatsapp')
    sendTextMessage.mockClear()
    await runCampaign(cId)
    expect(sendTextMessage).not.toHaveBeenCalled()
  })
})

// ─── cancelCampaign ───────────────────────────────────────────────────────────
describe('cancelCampaign', () => {
  test('sets campaign status to cancelled in DB', () => {
    const cId = seedCampaign('CancelTest')
    cancelCampaign(cId)
    const row = db.prepare("SELECT status FROM campaigns WHERE id=?").get(cId)
    expect(row.status).toBe('cancelled')
  })

  test('sets pending messages to cancelled', () => {
    const cId = seedCampaign('CancelMsgs')
    cancelCampaign(cId)
    const pending = db.prepare("SELECT * FROM messages WHERE campaign_id=? AND status='pending'").all(cId)
    expect(pending).toHaveLength(0)
  })

  test('signals the running loop (sets ctrl.cancelled = true)', () => {
    const cId = seedCampaign('CancelSignal')
    const ctrl = { paused: false, cancelled: false }
    activeCampaigns.set(cId, ctrl)
    cancelCampaign(cId)
    expect(ctrl.cancelled).toBe(true)
    activeCampaigns.delete(cId)
  })
})

// ─── pauseCampaign / resumeCampaign ───────────────────────────────────────────
describe('pauseCampaign', () => {
  test('sets campaign status to paused in DB', () => {
    const cId = seedCampaign('PauseTest')
    db.prepare("UPDATE campaigns SET status='running' WHERE id=?").run(cId)
    pauseCampaign(cId)
    const row = db.prepare("SELECT status FROM campaigns WHERE id=?").get(cId)
    expect(row.status).toBe('paused')
  })

  test('sets ctrl.paused = true in activeCampaigns', () => {
    const cId = seedCampaign('PauseSignal')
    const ctrl = { paused: false, cancelled: false }
    activeCampaigns.set(cId, ctrl)
    pauseCampaign(cId)
    expect(ctrl.paused).toBe(true)
    activeCampaigns.delete(cId)
  })
})

describe('resumeCampaign', () => {
  test('sets ctrl.paused = false and campaign status to running', () => {
    const cId = seedCampaign('ResumeTest')
    const ctrl = { paused: true, cancelled: false }
    activeCampaigns.set(cId, ctrl)
    db.prepare("UPDATE campaigns SET status='paused' WHERE id=?").run(cId)
    resumeCampaign(cId)
    expect(ctrl.paused).toBe(false)
    const row = db.prepare("SELECT status FROM campaigns WHERE id=?").get(cId)
    expect(row.status).toBe('running')
    activeCampaigns.delete(cId)
  })
})
