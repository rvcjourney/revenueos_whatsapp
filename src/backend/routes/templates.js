const express = require('express')
const router = express.Router()
const { getDb } = require('../database')

router.get('/', (req, res) => {
  const db = getDb()
  res.json(db.prepare('SELECT * FROM templates ORDER BY created_at DESC').all())
})

router.get('/:id', (req, res) => {
  const db = getDb()
  const t = db.prepare('SELECT * FROM templates WHERE id = ?').get(req.params.id)
  if (!t) return res.status(404).json({ error: 'Not found' })
  res.json(t)
})

router.post('/', (req, res) => {
  const { name, message_text, media_path, media_type, variables, buttons_json } = req.body
  if (!name?.trim() || !message_text?.trim())
    return res.status(400).json({ error: 'name and message_text are required' })

  const db = getDb()
  const r = db.prepare(
    'INSERT INTO templates (name, message_text, media_path, media_type, variables, buttons_json, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    name.trim(),
    message_text,
    media_path || null,
    media_type || null,
    variables ? JSON.stringify(variables) : null,
    buttons_json || null,
    req.user.userId
  )
  res.json(db.prepare('SELECT * FROM templates WHERE id = ?').get(r.lastInsertRowid))
})

router.put('/:id', (req, res) => {
  const { name, message_text, media_path, media_type, variables, buttons_json } = req.body
  const db = getDb()
  db.prepare(
    'UPDATE templates SET name=?, message_text=?, media_path=?, media_type=?, variables=?, buttons_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?'
  ).run(name, message_text, media_path || null, media_type || null, variables ? JSON.stringify(variables) : null, buttons_json || null, req.params.id)
  res.json(db.prepare('SELECT * FROM templates WHERE id = ?').get(req.params.id))
})

router.delete('/:id', (req, res) => {
  const db = getDb()
  const active = db.prepare(
    "SELECT name FROM campaigns WHERE template_id = ? AND status IN ('draft', 'running', 'paused')"
  ).all(req.params.id)
  if (active.length)
    return res.status(409).json({
      error: `Used by ${active.length} unfinished campaign${active.length > 1 ? 's' : ''} (${active.slice(0, 3).map((c) => c.name).join(', ')}). Finish, cancel or delete ${active.length > 1 ? 'them' : 'it'} first.`,
    })
  db.exec('BEGIN')
  try {
    // Finished campaigns keep their history; they just no longer link to the template
    db.prepare('UPDATE campaigns SET template_id = NULL WHERE template_id = ?').run(req.params.id)
    db.prepare('DELETE FROM templates WHERE id = ?').run(req.params.id)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    return res.status(500).json({ error: e.message })
  }
  res.json({ success: true })
})

module.exports = router
