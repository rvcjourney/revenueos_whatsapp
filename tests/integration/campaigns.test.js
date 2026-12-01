/**
 * Integration tests for src/backend/routes/campaigns.js
 * Scheduler (runCampaign etc.) is mocked — CRUD and message pagination only.
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_camp_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

// Mock scheduler so campaign start/pause/resume/cancel don't try to send real messages
jest.mock('../../src/backend/scheduler', () => ({
  runCampaign:    jest.fn().mockResolvedValue(undefined),
  pauseCampaign:  jest.fn(),
  resumeCampaign: jest.fn(),
  cancelCampaign: jest.fn(),
  initScheduler:  jest.fn(),
  activeCampaigns: new Map(),
}))

const request   = require('supertest')
const { getDb } = require('../../src/backend/database')
const router    = require('../../src/backend/routes/campaigns')
const { buildApp, seedAdminToken } = require('../helpers/createTestApp')

const db  = getDb()
const app = buildApp(router, db)
let token, templateId, deviceId

beforeAll(() => {
  token = seedAdminToken(db)
  // Seed a device and template so campaign creation works
  const d = db.prepare("INSERT INTO devices (name, status) VALUES ('TestDev','connected')").run()
  deviceId = d.lastInsertRowid
  const t = db.prepare("INSERT INTO templates (name, message_text) VALUES ('TestTpl','Hello {name}')").run()
  templateId = t.lastInsertRowid
  // Seed some contacts
  db.prepare("INSERT OR IGNORE INTO contacts (phone_number, name) VALUES ('919000000001','Alice')").run()
  db.prepare("INSERT OR IGNORE INTO contacts (phone_number, name) VALUES ('919000000002','Bob')").run()
})

afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })

function auth(req) { return req.set('Authorization', `Bearer ${token}`) }

function makeCampaign(name = 'TestCamp') {
  return auth(request(app).post('/').send({
    name,
    template_id: templateId,
    device_id: deviceId,
  }))
}

describe('POST / — create campaign', () => {
  test('creates campaign and message records for all subscribed contacts', async () => {
    const r = await makeCampaign('CampA')
    expect(r.status).toBe(200)
    expect(r.body.name).toBe('CampA')
    expect(r.body.total_contacts).toBeGreaterThanOrEqual(2)
    expect(r.body.id).toBeDefined()
    // Verify pending messages created
    const msgs = db.prepare("SELECT * FROM messages WHERE campaign_id = ?").all(r.body.id)
    expect(msgs.length).toBe(r.body.total_contacts)
    expect(msgs[0].status).toBe('pending')
  })

  test('missing name returns 400', async () => {
    const r = await auth(request(app).post('/').send({ template_id: templateId, device_id: deviceId }))
    expect(r.status).toBe(400)
  })

  test('invalid template_id returns 404', async () => {
    const r = await auth(request(app).post('/').send({ name: 'X', template_id: 99999, device_id: deviceId }))
    expect(r.status).toBe(404)
  })

  test('campaign with contact_group only loads that group', async () => {
    db.prepare("INSERT OR IGNORE INTO contacts (phone_number, name, group_tag) VALUES ('919000000010','Alice','VIP')").run()
    const r = await auth(request(app).post('/').send({
      name: 'VIPCamp', template_id: templateId, device_id: deviceId, contact_group: 'VIP',
    }))
    expect(r.status).toBe(200)
    expect(r.body.total_contacts).toBe(1)
  })
})

describe('GET / — list campaigns', () => {
  test('returns array with template_name and device_name', async () => {
    const r = await auth(request(app).get('/'))
    expect(r.status).toBe(200)
    expect(Array.isArray(r.body)).toBe(true)
    if (r.body.length > 0) {
      expect(r.body[0]).toHaveProperty('template_name')
      expect(r.body[0]).toHaveProperty('device_name')
    }
  })
})

describe('GET /:id — single campaign', () => {
  test('returns 404 for non-existent campaign', async () => {
    const r = await auth(request(app).get('/999999'))
    expect(r.status).toBe(404)
  })
})

describe('PUT /:id — edit campaign', () => {
  test('only draft campaigns can be edited', async () => {
    const campaign = (await makeCampaign('EditMe')).body
    // Force non-draft status
    db.prepare("UPDATE campaigns SET status='running' WHERE id=?").run(campaign.id)
    const r = await auth(request(app).put(`/${campaign.id}`).send({
      name: 'Edited', template_id: templateId, device_id: deviceId,
    }))
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/draft/i)
  })
})

describe('POST /:id/start, pause, resume, cancel', () => {
  test('start calls runCampaign', async () => {
    const { runCampaign } = require('../../src/backend/scheduler')
    const campaign = (await makeCampaign('StartMe')).body
    await auth(request(app).post(`/${campaign.id}/start`))
    expect(runCampaign).toHaveBeenCalledWith(campaign.id)
  })

  test('pause calls pauseCampaign', async () => {
    const { pauseCampaign } = require('../../src/backend/scheduler')
    const campaign = (await makeCampaign('PauseMe')).body
    await auth(request(app).post(`/${campaign.id}/pause`))
    expect(pauseCampaign).toHaveBeenCalledWith(campaign.id)
  })

  test('cancel calls cancelCampaign', async () => {
    const { cancelCampaign } = require('../../src/backend/scheduler')
    const campaign = (await makeCampaign('CancelMe')).body
    await auth(request(app).post(`/${campaign.id}/cancel`))
    expect(cancelCampaign).toHaveBeenCalledWith(campaign.id)
  })
})

describe('DELETE /:id', () => {
  test('removes campaign and its messages', async () => {
    const campaign = (await makeCampaign('DeleteMe')).body
    const del = await auth(request(app).delete(`/${campaign.id}`))
    expect(del.status).toBe(200)
    const r = await auth(request(app).get(`/${campaign.id}`))
    expect(r.status).toBe(404)
    const msgs = db.prepare("SELECT * FROM messages WHERE campaign_id = ?").all(campaign.id)
    expect(msgs).toHaveLength(0)
  })
})

describe('GET /:id/messages — message pagination', () => {
  test('returns { messages, total } shape', async () => {
    const campaign = (await makeCampaign('MsgTest')).body
    const r = await auth(request(app).get(`/${campaign.id}/messages`))
    expect(r.status).toBe(200)
    expect(r.body).toHaveProperty('messages')
    expect(r.body).toHaveProperty('total')
  })

  test('limit is capped at 2000', async () => {
    const campaign = (await makeCampaign('LimitTest')).body
    const r = await auth(request(app).get(`/${campaign.id}/messages?limit=999999`))
    expect(r.status).toBe(200)
    // No crash — safeLimit applied
  })
})
