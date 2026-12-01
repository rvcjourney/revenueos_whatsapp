/**
 * Integration tests for src/backend/routes/autoreply.js
 * Covers: auto-reply rules CRUD + toggle, welcome messages CRUD + toggle.
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_ar_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

const request = require('supertest')
const { getDb } = require('../../src/backend/database')
const router   = require('../../src/backend/routes/autoreply')
const { buildApp, seedAdminToken } = require('../helpers/createTestApp')

const db  = getDb()
const app = buildApp(router, db)
let token

beforeAll(() => { token = seedAdminToken(db) })
afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })

function auth(req) { return req.set('Authorization', `Bearer ${token}`) }

// ─── Auto-reply rules ─────────────────────────────────────────────────────────
describe('POST / — create auto-reply rule', () => {
  test('creates a rule with all fields', async () => {
    const r = await auth(request(app).post('/').send({
      keyword: 'hello',
      match_type: 'exact',
      reply_message: 'Hi there!',
      is_active: true,
    }))
    expect(r.status).toBe(200)
    expect(r.body.keyword).toBe('hello')
    expect(r.body.match_type).toBe('exact')
    expect(r.body.reply_message).toBe('Hi there!')
    expect(r.body.is_active).toBe(1)
  })

  test('missing keyword returns 400', async () => {
    const r = await auth(request(app).post('/').send({ reply_message: 'test' }))
    expect(r.status).toBe(400)
  })

  test('missing reply_message returns 400', async () => {
    const r = await auth(request(app).post('/').send({ keyword: 'hi' }))
    expect(r.status).toBe(400)
  })

  test('defaults match_type to "contains"', async () => {
    const r = await auth(request(app).post('/').send({ keyword: 'info', reply_message: 'Info reply' }))
    expect(r.body.match_type).toBe('contains')
  })
})

describe('GET / — list rules', () => {
  test('returns an array', async () => {
    const r = await auth(request(app).get('/'))
    expect(r.status).toBe(200)
    expect(Array.isArray(r.body)).toBe(true)
  })
})

describe('PUT /:id — update rule', () => {
  test('updates keyword and reply_message', async () => {
    const created = (await auth(request(app).post('/').send({ keyword: 'old', reply_message: 'old reply' }))).body
    const r = await auth(request(app).put(`/${created.id}`).send({
      keyword: 'new', match_type: 'contains', reply_message: 'new reply', is_active: 1,
    }))
    expect(r.status).toBe(200)
    expect(r.body.keyword).toBe('new')
    expect(r.body.reply_message).toBe('new reply')
  })
})

describe('PATCH /:id/toggle — toggle is_active', () => {
  test('toggles is_active from 1 to 0', async () => {
    const created = (await auth(request(app).post('/').send({
      keyword: 'toggle_me', reply_message: 'toggle reply', is_active: true,
    }))).body
    expect(created.is_active).toBe(1)
    const r = await auth(request(app).patch(`/${created.id}/toggle`))
    expect(r.status).toBe(200)
    expect(r.body.is_active).toBe(0)
  })

  test('toggles is_active from 0 to 1', async () => {
    const created = (await auth(request(app).post('/').send({
      keyword: 'toggle_back', reply_message: 'r', is_active: false,
    }))).body
    expect(created.is_active).toBe(0)
    const r = await auth(request(app).patch(`/${created.id}/toggle`))
    expect(r.body.is_active).toBe(1)
  })

  test('non-existent rule returns 404', async () => {
    const r = await auth(request(app).patch('/999999/toggle'))
    expect(r.status).toBe(404)
  })
})

describe('DELETE /:id', () => {
  test('deletes the rule', async () => {
    const created = (await auth(request(app).post('/').send({ keyword: 'bye', reply_message: 'Bye!' }))).body
    const del = await auth(request(app).delete(`/${created.id}`))
    expect(del.status).toBe(200)
    // Verify removed
    const list = await auth(request(app).get('/'))
    expect(list.body.some(r => r.id === created.id)).toBe(false)
  })
})

// ─── Welcome messages ─────────────────────────────────────────────────────────
describe('POST /welcome', () => {
  test('creates welcome message', async () => {
    const r = await auth(request(app).post('/welcome').send({ message_text: 'Welcome!', is_active: true }))
    expect(r.status).toBe(200)
    expect(r.body.message_text).toBe('Welcome!')
    expect(r.body.is_active).toBe(1)
  })

  test('missing message_text returns 400', async () => {
    const r = await auth(request(app).post('/welcome').send({}))
    expect(r.status).toBe(400)
  })
})

describe('PATCH /welcome/:id/toggle', () => {
  test('toggles welcome message is_active', async () => {
    const created = (await auth(request(app).post('/welcome').send({
      message_text: 'Hi new visitor!', is_active: true,
    }))).body
    const r = await auth(request(app).patch(`/welcome/${created.id}/toggle`))
    expect(r.status).toBe(200)
    expect(r.body.is_active).toBe(0)
  })
})
