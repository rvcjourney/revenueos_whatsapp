/**
 * Test helper: wraps an Express router in a minimal app with a real DB-backed
 * auth middleware. Each integration test file sets process.env.USER_DATA_PATH
 * to a unique temp dir BEFORE requiring this file or any backend modules.
 */
const express = require('express')
const crypto = require('crypto')

/**
 * Build a minimal Express app around the given router.
 * Auth middleware reads sessions from the already-initialised DB.
 */
function buildApp(router, db) {
  const app = express()
  app.use(express.json())
  app.use((req, res, next) => {
    const token = (req.headers.authorization || '').replace('Bearer ', '')
    if (token) {
      const s = db.prepare(
        "SELECT * FROM auth_sessions WHERE token = ? AND (expires_at IS NULL OR expires_at > ?)"
      ).get(token, new Date().toISOString())
      if (s) req.user = { userId: s.user_id, name: s.name, email: s.email, role: s.role }
    }
    next()
  })
  app.use('/', router)
  return app
}

/** Insert an admin session token into the DB and return it. */
function seedAdminToken(db) {
  const user = db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get()
  if (!user) throw new Error('No admin user found in test DB')
  const token = crypto.randomBytes(16).toString('hex')
  const expires = new Date(Date.now() + 86400000).toISOString()
  db.prepare(
    'INSERT OR REPLACE INTO auth_sessions (token, user_id, name, email, role, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(token, user.id, user.name, user.email, 'admin', expires)
  return token
}

/** Insert a staff (non-admin) session token and return it. */
function seedStaffToken(db) {
  const { hashPassword } = require('../../src/backend/routes/users')
  let user = db.prepare("SELECT * FROM users WHERE role = 'staff' LIMIT 1").get()
  if (!user) {
    const r = db.prepare(
      "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'staff')"
    ).run('Staff User', 'staff@test.com', hashPassword('staff123'))
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(r.lastInsertRowid)
  }
  const token = crypto.randomBytes(16).toString('hex')
  const expires = new Date(Date.now() + 86400000).toISOString()
  db.prepare(
    'INSERT OR REPLACE INTO auth_sessions (token, user_id, name, email, role, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(token, user.id, user.name, user.email, 'staff', expires)
  return token
}

module.exports = { buildApp, seedAdminToken, seedStaffToken }
