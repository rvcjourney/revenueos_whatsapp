/**
 * Integration tests for settings endpoints in server.js
 * Verifies: private key filtering on GET, admin-only on PUT, private key write blocked.
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_settings_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

// Mock Baileys & nodemailer so server.js can be required safely in tests
jest.mock('../../src/backend/whatsapp', () => ({
  connectDevice:   jest.fn().mockResolvedValue({}),
  addSSEClient:    jest.fn().mockReturnValue(() => {}),
  broadcastEvent:  jest.fn(),
  sessions:        new Map(),
}))
jest.mock('nodemailer', () => ({ createTransport: jest.fn(() => ({ sendMail: jest.fn() })) }))

const request   = require('supertest')
const { getDb } = require('../../src/backend/database')
const { app }   = require('../../src/backend/server')
const { seedAdminToken, seedStaffToken } = require('../helpers/createTestApp')

const db = getDb()
let adminToken, staffToken

beforeAll(() => {
  adminToken = seedAdminToken(db)
  staffToken = seedStaffToken(db)

  // Plant a private key in settings to verify it is filtered
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pending_otp', 'secret123')").run()
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('activated_machine', 'machXYZ')").run()
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('activation_method', 'otp')").run()
})

afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })

describe('GET /api/settings', () => {
  test('does NOT return pending_otp', async () => {
    const r = await request(app).get('/api/settings').set('Authorization', `Bearer ${adminToken}`)
    expect(r.status).toBe(200)
    expect(r.body).not.toHaveProperty('pending_otp')
  })

  test('does NOT return activated_machine', async () => {
    const r = await request(app).get('/api/settings').set('Authorization', `Bearer ${adminToken}`)
    expect(r.body).not.toHaveProperty('activated_machine')
  })

  test('does NOT return activation_method', async () => {
    const r = await request(app).get('/api/settings').set('Authorization', `Bearer ${adminToken}`)
    expect(r.body).not.toHaveProperty('activation_method')
  })

  test('returns normal settings (app_name, default delays)', async () => {
    const r = await request(app).get('/api/settings').set('Authorization', `Bearer ${adminToken}`)
    expect(r.body).toHaveProperty('app_name')
    expect(r.body).toHaveProperty('default_delay_min')
  })
})

describe('PUT /api/settings', () => {
  test('admin can update a normal setting', async () => {
    const r = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ app_name: 'TestAppName' })
    expect(r.status).toBe(200)
    const check = db.prepare("SELECT value FROM settings WHERE key='app_name'").get()
    expect(check.value).toBe('TestAppName')
  })

  test('silently skips private keys — pending_otp is not overwritten', async () => {
    await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pending_otp: 'HIJACKED', app_name: 'ok' })
    const row = db.prepare("SELECT value FROM settings WHERE key='pending_otp'").get()
    expect(row?.value).toBe('secret123') // unchanged
  })

  test('staff (non-admin) gets 403', async () => {
    const r = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ app_name: 'Hacked' })
    expect(r.status).toBe(403)
  })
})
