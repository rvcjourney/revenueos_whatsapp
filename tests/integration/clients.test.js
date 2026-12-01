/**
 * Integration tests for src/backend/routes/clients.js
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_clients_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

const request = require('supertest')
const { getDb } = require('../../src/backend/database')
const router   = require('../../src/backend/routes/clients')
const { buildApp, seedAdminToken } = require('../helpers/createTestApp')

const db  = getDb()
const app = buildApp(router, db)
let token, templateId, deviceId

beforeAll(() => {
  token = seedAdminToken(db)
  const t = db.prepare("INSERT INTO templates (name, message_text) VALUES ('ClientTpl','Hi')").run()
  const d = db.prepare("INSERT INTO devices (name) VALUES ('ClientDev')").run()
  templateId = t.lastInsertRowid
  deviceId = d.lastInsertRowid
})
afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })

function auth(req) { return req.set('Authorization', `Bearer ${token}`) }
function addClient(name = 'ACME') {
  return auth(request(app).post('/').send({ name, phone: '9999999999', email: 'a@b.com' }))
}

describe('POST / — create client', () => {
  test('creates client and returns it with id', async () => {
    const r = await addClient('TechCorp')
    expect(r.status).toBe(200)
    expect(r.body.name).toBe('TechCorp')
    expect(r.body.id).toBeDefined()
  })

  test('missing name returns 400', async () => {
    const r = await auth(request(app).post('/').send({ phone: '1234567890' }))
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/name/i)
  })

  test('blank name returns 400', async () => {
    const r = await auth(request(app).post('/').send({ name: '   ' }))
    expect(r.status).toBe(400)
  })
})

describe('GET / — list clients', () => {
  test('returns array with campaign_count and contact_count', async () => {
    const r = await auth(request(app).get('/'))
    expect(r.status).toBe(200)
    expect(Array.isArray(r.body)).toBe(true)
    if (r.body.length > 0) {
      expect(r.body[0]).toHaveProperty('campaign_count')
      expect(r.body[0]).toHaveProperty('contact_count')
    }
  })
})

describe('PUT /:id — update client', () => {
  test('updates client name', async () => {
    const created = (await addClient('OldCo')).body
    const r = await auth(request(app).put(`/${created.id}`).send({ name: 'NewCo', phone: '', email: '' }))
    expect(r.status).toBe(200)
    expect(r.body.name).toBe('NewCo')
  })
})

describe('DELETE /:id — delete client (detach behavior)', () => {
  test('deletes client and NULLs client_id on related campaigns and contacts', async () => {
    const client = (await addClient('Detach Co')).body

    // Seed a campaign and contact linked to this client (use seeded IDs for FK compliance)
    db.prepare("INSERT INTO campaigns (name, template_id, device_id, client_id) VALUES ('C',?,?,?)")
      .run(templateId, deviceId, client.id)
    db.prepare("INSERT OR IGNORE INTO contacts (phone_number, client_id) VALUES ('79999999999', ?)")
      .run(client.id)

    const del = await auth(request(app).delete(`/${client.id}`))
    expect(del.status).toBe(200)

    // campaign and contact still exist but client_id = NULL
    const camp = db.prepare("SELECT client_id FROM campaigns WHERE name = 'C'").get()
    expect(camp?.client_id).toBeNull()
    const cont = db.prepare("SELECT client_id FROM contacts WHERE phone_number = '79999999999'").get()
    expect(cont?.client_id).toBeNull()
  })
})
