const express = require('express')
const router = express.Router()
const { getDb } = require('../database')

router.get('/', (req, res) => {
  const db = getDb()
  const clients = db.prepare(`
    SELECT cl.*,
      COUNT(DISTINCT c.id) AS campaign_count,
      COUNT(DISTINCT ct.id) AS contact_count
    FROM clients cl
    LEFT JOIN campaigns c ON c.client_id = cl.id
    LEFT JOIN contacts ct ON ct.client_id = cl.id
    GROUP BY cl.id
    ORDER BY cl.created_at DESC
  `).all()
  res.json(clients)
})

router.post('/', (req, res) => {
  const { name, phone, email, description } = req.body
  if (!name?.trim()) return res.status(400).json({ error: 'name is required' })
  const db = getDb()
  const r = db.prepare(
    'INSERT INTO clients (name, phone, email, description) VALUES (?, ?, ?, ?)'
  ).run(name.trim(), phone || '', email || '', description || '')
  res.json(db.prepare('SELECT * FROM clients WHERE id = ?').get(r.lastInsertRowid))
})

router.put('/:id', (req, res) => {
  const { name, phone, email, description } = req.body
  if (!name?.trim()) return res.status(400).json({ error: 'name is required' })
  const db = getDb()
  db.prepare('UPDATE clients SET name=?, phone=?, email=?, description=? WHERE id=?')
    .run(name.trim(), phone || '', email || '', description || '', req.params.id)
  res.json(db.prepare('SELECT * FROM clients WHERE id = ?').get(req.params.id))
})

router.delete('/:id', (req, res) => {
  const db = getDb()
  // Detach rather than cascade-delete — preserve campaigns/contacts
  db.prepare('UPDATE campaigns SET client_id = NULL WHERE client_id = ?').run(req.params.id)
  db.prepare('UPDATE contacts SET client_id = NULL WHERE client_id = ?').run(req.params.id)
  db.prepare('DELETE FROM clients WHERE id = ?').run(req.params.id)
  res.json({ success: true })
})

module.exports = router
