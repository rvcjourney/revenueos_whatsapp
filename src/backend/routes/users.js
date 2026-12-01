const express = require('express')
const crypto = require('crypto')
const { getMainDb } = require('../database')

const router = express.Router()

function isAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin access required' })
  next()
}

// scrypt with random salt — stored as "scrypt:salt:hash"
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(String(pw), salt, 64).toString('hex')
  return `scrypt:${salt}:${hash}`
}

// Verify password — handles both legacy SHA-256 and new scrypt hashes
function verifyPassword(pw, stored) {
  if (stored.startsWith('scrypt:')) {
    const [, salt, hash] = stored.split(':')
    const derived = crypto.scryptSync(String(pw), salt, 64).toString('hex')
    return crypto.timingSafeEqual(Buffer.from(derived), Buffer.from(hash))
  }
  // Legacy SHA-256 — compare then upgrade handled at login
  const legacy = crypto.createHash('sha256').update(String(pw)).digest('hex')
  return crypto.timingSafeEqual(Buffer.from(legacy.padEnd(128, '0')), Buffer.from(stored.padEnd(128, '0')))
}

// GET /api/users — list all users (admin only)
router.get('/', isAdmin, (req, res) => {
  const db = getMainDb()
  const users = db.prepare('SELECT id, name, email, role, is_active, created_at FROM users ORDER BY created_at ASC').all()
  res.json(users)
})

// POST /api/users — create new user (admin only)
router.post('/', isAdmin, (req, res) => {
  const { name, email, password, role } = req.body
  if (!name || !email || !password) return res.status(400).json({ error: 'Name, email and password are required' })
  if (String(password).length < 4) return res.status(400).json({ error: 'Password must be at least 4 characters' })
  const db = getMainDb()
  const count = db.prepare('SELECT COUNT(*) as n FROM users WHERE is_active=1').get().n
  if (count >= 10) return res.status(400).json({ error: 'Maximum 10 users allowed' })
  try {
    const result = db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)')
      .run(String(name).trim(), String(email).trim().toLowerCase(), hashPassword(password), role === 'admin' ? 'admin' : 'staff')
    res.json({ success: true, id: Number(result.lastInsertRowid) })
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(400).json({ error: 'Email already exists' })
    res.status(500).json({ error: e.message })
  }
})

// PUT /api/users/:id — update user (admin only)
router.put('/:id', isAdmin, (req, res) => {
  const { name, email, password, role, is_active } = req.body
  const db = getMainDb()
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(Number(req.params.id))
  if (!user) return res.status(404).json({ error: 'User not found' })

  const updatedName     = name     !== undefined ? String(name).trim()                  : user.name
  const updatedEmail    = email    !== undefined ? String(email).trim().toLowerCase()   : user.email
  const updatedRole     = role     !== undefined ? (role === 'admin' ? 'admin' : 'staff') : user.role
  const updatedActive   = is_active !== undefined ? (is_active ? 1 : 0)                : user.is_active
  const updatedHash     = password  ? hashPassword(password)                            : user.password_hash

  // Approving a signup must respect the same limit as creating a user
  if (updatedActive && !user.is_active) {
    const count = db.prepare('SELECT COUNT(*) as n FROM users WHERE is_active=1').get().n
    if (count >= 10) return res.status(400).json({ error: 'Maximum 10 users allowed' })
  }

  try {
    db.prepare('UPDATE users SET name=?, email=?, password_hash=?, role=?, is_active=? WHERE id=?')
      .run(updatedName, updatedEmail, updatedHash, updatedRole, updatedActive, Number(req.params.id))
    res.json({ success: true })
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(400).json({ error: 'Email already exists' })
    res.status(500).json({ error: e.message })
  }
})

// DELETE /api/users/:id — delete user (admin only, cannot delete self)
router.delete('/:id', isAdmin, (req, res) => {
  const targetId = Number(req.params.id)
  if (targetId === req.user.userId) return res.status(400).json({ error: 'Cannot delete your own account' })
  const db = getMainDb()
  db.prepare('DELETE FROM users WHERE id=?').run(targetId)
  res.json({ success: true })
})

module.exports = router
module.exports.hashPassword = hashPassword
module.exports.verifyPassword = verifyPassword
