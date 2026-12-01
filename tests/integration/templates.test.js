/**
 * Integration tests for src/backend/routes/templates.js
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_tpl_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

const request = require('supertest')
const { getDb } = require('../../src/backend/database')
const router   = require('../../src/backend/routes/templates')
const { buildApp, seedAdminToken } = require('../helpers/createTestApp')

const db  = getDb()
const app = buildApp(router, db)
let token

beforeAll(() => { token = seedAdminToken(db) })
afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })

function auth(req) { return req.set('Authorization', `Bearer ${token}`) }

function createTemplate(name = 'Tpl', msg = 'Hello {name}') {
  return auth(request(app).post('/').send({ name, message_text: msg }))
}

describe('POST / — create template', () => {
  test('creates and returns template with correct fields', async () => {
    const r = await createTemplate('MyTpl', 'Hi {name}, welcome!')
    expect(r.status).toBe(200)
    expect(r.body.name).toBe('MyTpl')
    expect(r.body.message_text).toBe('Hi {name}, welcome!')
    expect(r.body.id).toBeDefined()
  })

  test('missing name returns 400', async () => {
    const r = await auth(request(app).post('/').send({ message_text: 'text only' }))
    expect(r.status).toBe(400)
  })

  test('missing message_text returns 400', async () => {
    const r = await auth(request(app).post('/').send({ name: 'NoMsg' }))
    expect(r.status).toBe(400)
  })
})

describe('GET / — list templates', () => {
  test('returns an array', async () => {
    const r = await auth(request(app).get('/'))
    expect(r.status).toBe(200)
    expect(Array.isArray(r.body)).toBe(true)
  })
})

describe('GET /:id — get single template', () => {
  test('returns the template', async () => {
    const created = (await createTemplate('FetchMe')).body
    const r = await auth(request(app).get(`/${created.id}`))
    expect(r.status).toBe(200)
    expect(r.body.id).toBe(created.id)
  })

  test('non-existent id returns 404', async () => {
    const r = await auth(request(app).get('/999999'))
    expect(r.status).toBe(404)
  })
})

describe('PUT /:id — update template', () => {
  test('updates name and message_text', async () => {
    const created = (await createTemplate('OldName')).body
    const r = await auth(request(app).put(`/${created.id}`).send({
      name: 'UpdatedName',
      message_text: 'Updated body',
    }))
    expect(r.status).toBe(200)
    expect(r.body.name).toBe('UpdatedName')
    expect(r.body.message_text).toBe('Updated body')
  })
})

describe('DELETE /:id', () => {
  test('deletes the template', async () => {
    const created = (await createTemplate('DeleteMe')).body
    const del = await auth(request(app).delete(`/${created.id}`))
    expect(del.status).toBe(200)
    const get = await auth(request(app).get(`/${created.id}`))
    expect(get.status).toBe(404)
  })
})
