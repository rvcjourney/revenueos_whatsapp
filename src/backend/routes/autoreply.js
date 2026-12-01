const express = require('express')
const router = express.Router()
const { getDb } = require('../database')

// ─── Auto-reply Rules ─────────────────────────────────────────────────────────
router.get('/', (req, res) => {
  res.json(getDb().prepare('SELECT * FROM autoreply_rules ORDER BY created_at DESC').all())
})

router.post('/', (req, res) => {
  const { keyword, match_type, reply_message, media_path, is_active } = req.body
  if (!keyword?.trim() || !reply_message?.trim())
    return res.status(400).json({ error: 'keyword and reply_message required' })

  const db = getDb()
  const r = db.prepare(
    'INSERT INTO autoreply_rules (keyword, match_type, reply_message, media_path, is_active) VALUES (?, ?, ?, ?, ?)'
  ).run(keyword.trim(), match_type || 'contains', reply_message, media_path || null, is_active !== false ? 1 : 0)

  res.json(db.prepare('SELECT * FROM autoreply_rules WHERE id = ?').get(r.lastInsertRowid))
})

router.put('/:id', (req, res) => {
  const { keyword, match_type, reply_message, media_path, is_active } = req.body
  const db = getDb()
  db.prepare(
    'UPDATE autoreply_rules SET keyword=?, match_type=?, reply_message=?, media_path=?, is_active=? WHERE id=?'
  ).run(keyword, match_type, reply_message, media_path || null, is_active ? 1 : 0, req.params.id)
  res.json(db.prepare('SELECT * FROM autoreply_rules WHERE id = ?').get(req.params.id))
})

router.delete('/:id', (req, res) => {
  getDb().prepare('DELETE FROM autoreply_rules WHERE id = ?').run(req.params.id)
  res.json({ success: true })
})

router.patch('/:id/toggle', (req, res) => {
  const db = getDb()
  const rule = db.prepare('SELECT * FROM autoreply_rules WHERE id = ?').get(req.params.id)
  if (!rule) return res.status(404).json({ error: 'Not found' })
  const newVal = rule.is_active ? 0 : 1
  db.prepare('UPDATE autoreply_rules SET is_active = ? WHERE id = ?').run(newVal, req.params.id)
  res.json({ success: true, is_active: newVal })
})

// ─── Welcome Messages ─────────────────────────────────────────────────────────
router.get('/welcome', (req, res) => {
  res.json(getDb().prepare('SELECT * FROM welcome_messages ORDER BY created_at DESC').all())
})

router.post('/welcome', (req, res) => {
  const { message_text, media_path, is_active } = req.body
  if (!message_text?.trim()) return res.status(400).json({ error: 'message_text required' })

  const db = getDb()
  const r = db.prepare(
    'INSERT INTO welcome_messages (message_text, media_path, is_active) VALUES (?, ?, ?)'
  ).run(message_text, media_path || null, is_active !== false ? 1 : 0)

  res.json(db.prepare('SELECT * FROM welcome_messages WHERE id = ?').get(r.lastInsertRowid))
})

router.put('/welcome/:id', (req, res) => {
  const { message_text, media_path, is_active } = req.body
  const db = getDb()
  db.prepare(
    'UPDATE welcome_messages SET message_text=?, media_path=?, is_active=? WHERE id=?'
  ).run(message_text, media_path || null, is_active ? 1 : 0, req.params.id)
  res.json(db.prepare('SELECT * FROM welcome_messages WHERE id = ?').get(req.params.id))
})

router.delete('/welcome/:id', (req, res) => {
  getDb().prepare('DELETE FROM welcome_messages WHERE id = ?').run(req.params.id)
  res.json({ success: true })
})

router.patch('/welcome/:id/toggle', (req, res) => {
  const db = getDb()
  const msg = db.prepare('SELECT * FROM welcome_messages WHERE id = ?').get(req.params.id)
  if (!msg) return res.status(404).json({ error: 'Not found' })
  const newVal = msg.is_active ? 0 : 1
  db.prepare('UPDATE welcome_messages SET is_active = ? WHERE id = ?').run(newVal, req.params.id)
  res.json({ success: true, is_active: newVal })
})

module.exports = router
