/**
 * Integration tests for web signup:
 *   GET  /api/auth/status
 *   POST /api/auth/signup
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_signup_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

jest.mock('../../src/backend/whatsapp', () => ({
  connectDevice:  jest.fn().mockResolvedValue({}),
  addSSEClient:   jest.fn().mockReturnValue(() => {}),
  broadcastEvent: jest.fn(),
  sessions:       new Map(),
}))
jest.mock('nodemailer', () => ({ createTransport: jest.fn(() => ({ sendMail: jest.fn() })) }))

const request = require('supertest')
const { app } = require('../../src/backend/server')

const signup = (body) => request(app).post('/api/auth/signup').send(body)
const login  = (email, password) => request(app).post('/api/auth').send({ email, password })
const OWNER  = { email: 'owner@test.com', password: 'ownerpass1' }
const STAFF  = { email: 'staff@test.com', password: 'staffpass1' }

afterAll(() => {
  delete process.env.SKIP_ACTIVATION
  try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {}
})

// Tests run in order and share one database
describe('signup', () => {
  test('is disabled for the desktop build', async () => {
    delete process.env.SKIP_ACTIVATION
    expect((await request(app).get('/api/auth/status')).body).toEqual({ signupEnabled: false, needsSetup: false })
    expect((await signup(OWNER)).status).toBe(403)
    process.env.SKIP_ACTIVATION = '1'
  })

  test('rejects bad input', async () => {
    expect((await signup({ ...OWNER, email: 'nope' })).status).toBe(400)
    expect((await signup({ ...OWNER, password: 'short' })).status).toBe(400)
  })

  test('everyone gets in straight away and nobody becomes admin', async () => {
    for (const who of [OWNER, STAFF]) {
      const r = await signup({ ...who, role: 'admin' })
      expect(r.status).toBe(201)
      expect(r.body.user.role).toBe('user')
      expect(r.body.user.name).toBe(who.email.split('@')[0])
      const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${r.body.token}`)
      expect(me.body.email).toBe(who.email)
      expect((await login(who.email, who.password)).status).toBe(200)
    }
  })

  test('duplicate email is rejected regardless of case', async () => {
    expect((await signup({ ...STAFF, email: 'STAFF@test.com' })).status).toBe(409)
  })

  test('is rate limited', async () => {
    let last
    for (let i = 0; i < 11; i++) last = await signup({ ...STAFF, email: `u${i}@test.com` })
    expect(last.status).toBe(429)
  })
})

describe('moving shared data to workspaces', () => {
  const { getMainDb, getDb } = require('../../src/backend/database')
  const { runInWorkspace } = require('../../src/backend/workspace')
  const { migrateSharedData, disableDefaultAdmin } = require('../../src/backend/migrate-workspaces')

  test('existing data goes to the admin who signed up, once, and the default account is switched off', async () => {
    const main = getMainDb()
    const id = Number(main.prepare("INSERT INTO users (name, email, password_hash, role) VALUES ('Old', 'old@test.com', 'x', 'admin')").run().lastInsertRowid)
    main.prepare("INSERT INTO contacts (name, phone_number) VALUES ('kept', '933333333333')").run()
    fs.writeFileSync(path.join(TEST_DIR, 'uploads', 'pic.png'), 'x')

    migrateSharedData()
    disableDefaultAdmin()
    migrateSharedData()

    runInWorkspace(id, () => {
      expect(getDb().prepare('SELECT name FROM contacts').all().map((c) => c.name)).toEqual(['kept'])
      expect(getDb().prepare('SELECT COUNT(*) n FROM users').get().n).toBe(0)
    })
    expect(fs.existsSync(path.join(TEST_DIR, 'workspaces', String(id), 'uploads', 'pic.png'))).toBe(true)
    expect((await login('admin@example.com', 'admin123')).status).toBe(403)
  })
})
