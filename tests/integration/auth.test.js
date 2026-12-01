/**
 * Integration tests for auth endpoints in server.js:
 *   POST /api/auth     — login
 *   DELETE /api/auth   — logout
 *   GET /api/auth/me   — current user
 *   Login rate limiting (keyed by email)
 *   Session expiry
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_auth_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

jest.mock('../../src/backend/whatsapp', () => ({
  connectDevice:  jest.fn().mockResolvedValue({}),
  addSSEClient:   jest.fn().mockReturnValue(() => {}),
  broadcastEvent: jest.fn(),
  sessions:       new Map(),
}))
jest.mock('nodemailer', () => ({ createTransport: jest.fn(() => ({ sendMail: jest.fn() })) }))

const request   = require('supertest')
const { getDb } = require('../../src/backend/database')
const { app }   = require('../../src/backend/server')

const db = getDb()

afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })

// The DB is auto-seeded with admin@example.com / admin123 (SHA-256) via initializeSchema
describe('POST /api/auth — login', () => {
  test('correct credentials return a token and user object', async () => {
    const r = await request(app).post('/api/auth').send({ email: 'admin@example.com', password: 'admin123' })
    expect(r.status).toBe(200)
    expect(typeof r.body.token).toBe('string')
    expect(r.body.token).toHaveLength(64) // 32 random bytes = 64 hex chars
    expect(r.body.user.email).toBe('admin@example.com')
    expect(r.body.user.role).toBe('admin')
    // password_hash must NOT be in the response
    expect(r.body.user).not.toHaveProperty('password_hash')
  })

  test('wrong password returns 401', async () => {
    const r = await request(app).post('/api/auth').send({ email: 'admin@example.com', password: 'wrongpassword' })
    expect(r.status).toBe(401)
    expect(r.body.error).toMatch(/invalid/i)
  })

  test('non-existent email returns 401', async () => {
    const r = await request(app).post('/api/auth').send({ email: 'ghost@nowhere.com', password: 'any' })
    expect(r.status).toBe(401)
  })

  test('missing email returns 400', async () => {
    const r = await request(app).post('/api/auth').send({ password: 'admin123' })
    expect(r.status).toBe(400)
  })

  test('missing password returns 400', async () => {
    const r = await request(app).post('/api/auth').send({ email: 'admin@example.com' })
    expect(r.status).toBe(400)
  })
})

describe('GET /api/auth/me', () => {
  test('returns current user with valid token', async () => {
    const login = await request(app).post('/api/auth').send({ email: 'admin@example.com', password: 'admin123' })
    const r = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`)
    expect(r.status).toBe(200)
    expect(r.body.email).toBe('admin@example.com')
  })

  test('returns 401 with no token', async () => {
    const r = await request(app).get('/api/auth/me')
    expect(r.status).toBe(401)
  })

  test('returns 401 with an invalid token', async () => {
    const r = await request(app).get('/api/auth/me').set('Authorization', 'Bearer fakefakefake')
    expect(r.status).toBe(401)
  })
})

describe('DELETE /api/auth — logout', () => {
  test('invalidates the token (subsequent requests return 401)', async () => {
    const login = await request(app).post('/api/auth').send({ email: 'admin@example.com', password: 'admin123' })
    const { token } = login.body
    await request(app).delete('/api/auth').set('Authorization', `Bearer ${token}`)
    const r = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)
    expect(r.status).toBe(401)
  })
})

describe('Session expiry', () => {
  test('expired session token is rejected', async () => {
    // Insert a session that already expired
    const expiredToken = crypto.randomBytes(16).toString('hex')
    const pastDate = new Date(Date.now() - 1000).toISOString()
    const user = db.prepare("SELECT * FROM users LIMIT 1").get()
    db.prepare(
      'INSERT INTO auth_sessions (token, user_id, name, email, role, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(expiredToken, user.id, user.name, user.email, user.role, pastDate)

    const r = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expiredToken}`)
    expect(r.status).toBe(401)
  })
})

describe('Login rate limiting (keyed by email)', () => {
  test('after 10 failed attempts for the same email, returns 429', async () => {
    const uniqueEmail = `ratelimit_${Date.now()}@test.com`
    // Fire 10 attempts
    for (let i = 0; i < 10; i++) {
      await request(app).post('/api/auth').send({ email: uniqueEmail, password: 'wrong' })
    }
    // 11th must be rate-limited
    const r = await request(app).post('/api/auth').send({ email: uniqueEmail, password: 'wrong' })
    expect(r.status).toBe(429)
    expect(r.body.error).toMatch(/too many/i)
  })

  test('different emails do NOT share the rate limit counter', async () => {
    // Exhaust one email
    const emailA = `ra_${Date.now()}@test.com`
    for (let i = 0; i < 10; i++) {
      await request(app).post('/api/auth').send({ email: emailA, password: 'w' })
    }
    // A different email should NOT be blocked
    const emailB = `rb_${Date.now()}@test.com`
    const r = await request(app).post('/api/auth').send({ email: emailB, password: 'w' })
    expect(r.status).not.toBe(429)
  })
})
