const express = require('express')
const router = express.Router()
const { getDb } = require('../database')
const {
  connectDevice,
  disconnectDevice,
  getDeviceStatus,
  getQRCode,
  getGroups,
  getGroupMembers,
} = require('../whatsapp')

function canAccess(device, req) {
  if (req.user?.role === 'admin') return true
  return device.created_by === req.user?.userId || device.created_by === null
}

function enrichDevice(d, db) {
  const sent_last_25h = db.prepare(
    "SELECT COUNT(*) as n FROM messages WHERE device_id = ? AND status = 'sent' AND sent_at >= datetime('now', '-25 hours')"
  ).get(d.id).n
  return { ...d, currentStatus: getDeviceStatus(d.id), qr: getQRCode(d.id), sent_last_25h }
}

// GET all devices — staff see only their own
router.get('/', (req, res) => {
  const db = getDb()
  const isAdmin = req.user?.role === 'admin'
  const uid = req.user?.userId
  const sql = isAdmin
    ? 'SELECT * FROM devices ORDER BY created_at DESC'
    : 'SELECT * FROM devices WHERE (created_by = ? OR created_by IS NULL) ORDER BY created_at DESC'
  const devices = isAdmin ? db.prepare(sql).all() : db.prepare(sql).all(uid)
  res.json(devices.map((d) => enrichDevice(d, db)))
})

// GET single device
router.get('/:id', (req, res) => {
  const db = getDb()
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(req.params.id)
  if (!device) return res.status(404).json({ error: 'Not found' })
  if (!canAccess(device, req)) return res.status(403).json({ error: 'Access denied' })
  res.json(enrichDevice(device, db))
})

// PATCH set daily limit
router.patch('/:id/limit', (req, res) => {
  const db = getDb()
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(req.params.id)
  if (!device) return res.status(404).json({ error: 'Not found' })
  if (!canAccess(device, req)) return res.status(403).json({ error: 'Access denied' })
  const limit = Math.max(0, parseInt(req.body.daily_limit) || 0)
  db.prepare('UPDATE devices SET daily_limit = ? WHERE id = ?').run(limit, req.params.id)
  res.json({ success: true, daily_limit: limit })
})

// POST add new device — any user can add their own device
router.post('/', async (req, res) => {
  const { name } = req.body
  if (!name?.trim()) return res.status(400).json({ error: 'Name is required' })

  const db = getDb()
  const result = db.prepare("INSERT INTO devices (name, status, created_by) VALUES (?, 'disconnected', ?)").run(name.trim(), req.user.userId)
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(result.lastInsertRowid)

  connectDevice(device.id).catch((e) => console.error('Connect error:', e.message))
  res.json({ ...device, currentStatus: 'connecting', qr: null })
})

// DELETE device
router.delete('/:id', async (req, res) => {
  const { id } = req.params
  const db = getDb()
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(id)
  if (!device) return res.status(404).json({ error: 'Not found' })
  if (!canAccess(device, req)) return res.status(403).json({ error: 'Access denied' })
  // Deleting the phone of an unfinished campaign would leave it waiting for a phone that is gone
  const busy = db.prepare("SELECT name FROM campaigns WHERE device_id = ? AND status IN ('draft', 'running', 'paused')").all(id)
  if (busy.length) return res.status(409).json({
    error: `This phone is used by ${busy.length === 1 ? 'an unfinished campaign' : busy.length + ' unfinished campaigns'} (${busy.slice(0, 3).map((c) => c.name).join(', ')}). Finish or stop ${busy.length === 1 ? 'it' : 'them'} first.`,
  })

  try { await disconnectDevice(id) } catch {}
  try {
    db.exec('BEGIN')
    db.prepare('UPDATE messages SET device_id = NULL WHERE device_id = ?').run(id)
    db.prepare('UPDATE campaigns SET device_id = NULL WHERE device_id = ?').run(id)
    db.prepare('UPDATE received_messages SET device_id = NULL WHERE device_id = ?').run(id)
    db.prepare('UPDATE scheduled_jobs SET device_id = NULL WHERE device_id = ?').run(id)
    db.prepare('DELETE FROM devices WHERE id = ?').run(id)
    db.exec('COMMIT')
    res.json({ success: true })
  } catch (e) {
    db.exec('ROLLBACK')
    res.status(500).json({ error: e.message })
  }
})

// POST reconnect
router.post('/:id/reconnect', async (req, res) => {
  const { id } = req.params
  const db = getDb()
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(id)
  if (!device) return res.status(404).json({ error: 'Not found' })
  if (!canAccess(device, req)) return res.status(403).json({ error: 'Access denied' })

  try { await disconnectDevice(id) } catch {}
  connectDevice(id).catch((e) => console.error('Reconnect error:', e.message))
  res.json({ success: true, status: 'connecting' })
})

// POST logout (remove session)
router.post('/:id/logout', async (req, res) => {
  const { id } = req.params
  const db = getDb()
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(id)
  if (!device) return res.status(404).json({ error: 'Not found' })
  if (!canAccess(device, req)) return res.status(403).json({ error: 'Access denied' })

  try { await disconnectDevice(id) } catch {}
  db.prepare("UPDATE devices SET status = 'disconnected', phone_number = NULL WHERE id = ?").run(id)
  res.json({ success: true })
})

// GET groups from a connected device
router.get('/:id/groups', async (req, res) => {
  try {
    const groups = await getGroups(req.params.id)
    res.json(groups)
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

// GET group members
router.get('/:id/groups/:groupId/members', async (req, res) => {
  try {
    const members = await getGroupMembers(req.params.id, req.params.groupId)
    res.json(members)
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

module.exports = router
