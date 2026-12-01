/**
 * Integration tests for src/backend/routes/reports.js
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_rep_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

const request  = require('supertest')
const { getDb } = require('../../src/backend/database')
const router   = require('../../src/backend/routes/reports')
const { buildApp, seedAdminToken } = require('../helpers/createTestApp')

const db  = getDb()
const app = buildApp(router, db)
let token, campaignId

beforeAll(() => {
  token = seedAdminToken(db)

  // Seed a device, template, campaign, and messages for report tests
  const d = db.prepare("INSERT INTO devices (name) VALUES ('RepDev')").run()
  const t = db.prepare("INSERT INTO templates (name, message_text) VALUES ('RepTpl','Hi')").run()
  const c = db.prepare(
    "INSERT INTO campaigns (name, template_id, device_id, status, sent_count, failed_count, replied_count) VALUES ('RepCamp',?,?,'completed',5,1,2)"
  ).run(t.lastInsertRowid, d.lastInsertRowid)
  campaignId = c.lastInsertRowid

  db.prepare(
    "INSERT INTO messages (campaign_id, device_id, phone_number, message_text, status, sent_at) VALUES (?,?,?,?,'sent',CURRENT_TIMESTAMP)"
  ).run(campaignId, d.lastInsertRowid, '919000000099', 'Hi')
})

afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })

function auth(req) { return req.set('Authorization', `Bearer ${token}`) }

describe('GET /summary', () => {
  test('returns { summary, campaigns } shape', async () => {
    const r = await auth(request(app).get('/summary'))
    expect(r.status).toBe(200)
    expect(r.body).toHaveProperty('summary')
    expect(r.body).toHaveProperty('campaigns')
    expect(Array.isArray(r.body.summary)).toBe(true)
    expect(Array.isArray(r.body.campaigns)).toBe(true)
  })
})

describe('GET /campaign/:id', () => {
  test('returns campaign report with stats, messages, replies', async () => {
    const r = await auth(request(app).get(`/campaign/${campaignId}`))
    expect(r.status).toBe(200)
    expect(r.body).toHaveProperty('campaign')
    expect(r.body).toHaveProperty('stats')
    expect(r.body).toHaveProperty('messages')
    expect(r.body).toHaveProperty('replies')
    expect(r.body.campaign.id).toBe(campaignId)
  })

  test('non-existent campaign returns 404', async () => {
    const r = await auth(request(app).get('/campaign/999999'))
    expect(r.status).toBe(404)
  })
})

describe('GET /daily', () => {
  test('returns an array of daily stats', async () => {
    const r = await auth(request(app).get('/daily'))
    expect(r.status).toBe(200)
    expect(Array.isArray(r.body)).toBe(true)
    expect(r.body.length).toBeGreaterThan(0)
    expect(r.body[0]).toHaveProperty('date')
    expect(r.body[0]).toHaveProperty('sent')
    expect(r.body[0]).toHaveProperty('failed')
  })

  test('?days=3 returns exactly 3 entries', async () => {
    const r = await auth(request(app).get('/daily?days=3'))
    expect(r.body).toHaveLength(3)
  })
})

describe('GET /export/:campaignId', () => {
  test('returns CSV with correct Content-Type', async () => {
    const r = await auth(request(app).get(`/export/${campaignId}`))
    expect(r.status).toBe(200)
    expect(r.headers['content-type']).toMatch(/text\/csv/)
  })

  test('CSV contains header and data rows', async () => {
    const r = await auth(request(app).get(`/export/${campaignId}`))
    expect(r.text).toContain('phone_number,contact_name,status')
    expect(r.text).toContain('919000000099')
  })
})
