const express = require('express')
const router = express.Router()
const { getDb } = require('../database')
const { normalizePhone } = require('../phone')
const { runCampaign, pauseCampaign, resumeCampaign, cancelCampaign } = require('../scheduler')

// Returns userId filter for staff, null for admin (sees all)
function userFilter(req) {
  return req.user?.role === 'admin' ? null : req.user?.userId
}

// Check if user can access a campaign
function canAccess(campaign, req) {
  if (req.user?.role === 'admin') return true
  return campaign.created_by === req.user?.userId || campaign.created_by === null
}

router.get('/', (req, res) => {
  const db = getDb()
  const { client_id } = req.query
  const uf = userFilter(req)

  let sql = `
    SELECT c.*, t.name AS template_name, d.name AS device_name, cl.name AS client_name
    FROM campaigns c
    LEFT JOIN templates t ON t.id = c.template_id
    LEFT JOIN devices d ON d.id = c.device_id
    LEFT JOIN clients cl ON cl.id = c.client_id
  `
  const params = []
  const conds = []
  if (client_id) { conds.push('c.client_id = ?'); params.push(client_id) }
  if (uf)        { conds.push('(c.created_by = ? OR c.created_by IS NULL)'); params.push(uf) }
  if (conds.length) sql += ' WHERE ' + conds.join(' AND ')
  sql += ' ORDER BY c.created_at DESC'
  res.json(db.prepare(sql).all(...params))
})

router.get('/:id', (req, res) => {
  const db = getDb()
  const campaign = db.prepare(`
    SELECT c.*, t.name AS template_name, d.name AS device_name, cl.name AS client_name
    FROM campaigns c
    LEFT JOIN templates t ON t.id = c.template_id
    LEFT JOIN devices d ON d.id = c.device_id
    LEFT JOIN clients cl ON cl.id = c.client_id
    WHERE c.id = ?
  `).get(req.params.id)
  if (!campaign) return res.status(404).json({ error: 'Not found' })
  if (!canAccess(campaign, req)) return res.status(403).json({ error: 'Access denied' })
  res.json(campaign)
})

router.post('/', (req, res) => {
  const { name, template_id, device_id, contact_group, phone_numbers, scheduled_at, client_id, campaign_type } = req.body
  if (!name || !template_id || !device_id)
    return res.status(400).json({ error: 'name, template_id, device_id required' })

  const db = getDb()
  const template = db.prepare('SELECT * FROM templates WHERE id = ?').get(template_id)
  if (!template) return res.status(404).json({ error: 'Template not found' })

  // All contacts visible to everyone
  let contacts = []
  if (phone_numbers?.length) {
    // Same number written twice gets one message
    contacts = [...new Set(phone_numbers.map((p) => normalizePhone(p) || String(p)))].map((p) => ({ phone_number: p, name: '' }))
  } else if (contact_group) {
    contacts = db.prepare('SELECT * FROM contacts WHERE group_tag = ? AND is_subscribed = 1').all(contact_group)
  } else {
    contacts = db.prepare('SELECT * FROM contacts WHERE is_subscribed = 1').all()
  }

  const r = db.prepare(`
    INSERT INTO campaigns (name, template_id, device_id, contact_group, total_contacts, scheduled_at, client_id, campaign_type, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(name, template_id, device_id, contact_group || null, contacts.length, scheduled_at || null, client_id || null, (campaign_type || 'MARKETING').toUpperCase(), req.user.userId)

  const campaignId = r.lastInsertRowid
  const msgType = (campaign_type || 'MARKETING').toUpperCase()

  const insertMsg = db.prepare(`
    INSERT INTO messages (campaign_id, device_id, phone_number, message_text, media_path, status, campaign_type)
    VALUES (?, ?, ?, ?, ?, 'pending', ?)
  `)
  db.exec('BEGIN')
  try {
    for (const c of contacts) {
      insertMsg.run(campaignId, device_id, c.phone_number, template.message_text, template.media_path || null, msgType)
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }

  res.json(db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId))
})

router.put('/:id', (req, res) => {
  const db = getDb()
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id)
  if (!campaign) return res.status(404).json({ error: 'Not found' })
  if (!canAccess(campaign, req)) return res.status(403).json({ error: 'Access denied' })
  if (campaign.external_ref) return res.status(400).json({ error: 'Campaigns from RevenueOS cannot be edited here' })
  if (campaign.status !== 'draft') return res.status(400).json({ error: 'Only draft campaigns can be edited' })

  const { name, template_id, device_id, contact_group, scheduled_at, client_id, campaign_type } = req.body
  if (!name || !template_id || !device_id) return res.status(400).json({ error: 'name, template_id, device_id required' })

  const template = db.prepare('SELECT * FROM templates WHERE id = ?').get(template_id)
  if (!template) return res.status(404).json({ error: 'Template not found' })

  let contacts = []
  if (contact_group) {
    contacts = db.prepare('SELECT * FROM contacts WHERE group_tag = ? AND is_subscribed = 1').all(contact_group)
  } else {
    contacts = db.prepare('SELECT * FROM contacts WHERE is_subscribed = 1').all()
  }

  const msgType = (campaign_type || 'MARKETING').toUpperCase()

  db.exec('BEGIN')
  try {
    db.prepare(`UPDATE campaigns SET name=?, template_id=?, device_id=?, contact_group=?, total_contacts=?, scheduled_at=?, client_id=?, campaign_type=? WHERE id=?`)
      .run(name, template_id, device_id, contact_group || null, contacts.length, scheduled_at || null, client_id || null, msgType, req.params.id)
    db.prepare('DELETE FROM messages WHERE campaign_id = ? AND status = ?').run(req.params.id, 'pending')
    const insertMsg = db.prepare(`INSERT INTO messages (campaign_id, device_id, phone_number, message_text, media_path, status, campaign_type) VALUES (?, ?, ?, ?, ?, 'pending', ?)`)
    for (const c of contacts) {
      insertMsg.run(req.params.id, device_id, c.phone_number, template.message_text, template.media_path || null, msgType)
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    return res.status(500).json({ error: e.message })
  }

  res.json(db.prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id))
})

router.post('/:id/start', (req, res) => {
  const campaign = getDb().prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id)
  if (!campaign || !canAccess(campaign, req)) return res.status(403).json({ error: 'Access denied' })
  runCampaign(parseInt(req.params.id)).catch(console.error)
  res.json({ success: true })
})

router.post('/:id/pause', (req, res) => {
  const campaign = getDb().prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id)
  if (!campaign || !canAccess(campaign, req)) return res.status(403).json({ error: 'Access denied' })
  pauseCampaign(parseInt(req.params.id))
  res.json({ success: true })
})

router.post('/:id/resume', (req, res) => {
  const campaign = getDb().prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id)
  if (!campaign || !canAccess(campaign, req)) return res.status(403).json({ error: 'Access denied' })
  resumeCampaign(parseInt(req.params.id))
  res.json({ success: true })
})

router.post('/:id/cancel', (req, res) => {
  const campaign = getDb().prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id)
  if (!campaign || !canAccess(campaign, req)) return res.status(403).json({ error: 'Access denied' })
  cancelCampaign(parseInt(req.params.id))
  res.json({ success: true })
})

router.delete('/:id', (req, res) => {
  const campaign = getDb().prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id)
  if (!campaign || !canAccess(campaign, req)) return res.status(403).json({ error: 'Access denied' })
  cancelCampaign(parseInt(req.params.id))
  const db = getDb()
  db.prepare('DELETE FROM messages WHERE campaign_id = ?').run(req.params.id)
  db.prepare('DELETE FROM campaigns WHERE id = ?').run(req.params.id)
  res.json({ success: true })
})

router.get('/:id/messages', (req, res) => {
  const db = getDb()
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id)
  if (!campaign || !canAccess(campaign, req)) return res.status(403).json({ error: 'Access denied' })

  const { status, limit = 200, offset = 0 } = req.query
  const safeLimit = Math.min(Math.max(1, parseInt(limit) || 200), 2000)
  let sql = 'SELECT * FROM messages WHERE campaign_id = ?'
  const params = [req.params.id]
  if (status) { sql += ' AND status = ?'; params.push(status) }
  sql += ' ORDER BY id ASC LIMIT ? OFFSET ?'
  params.push(safeLimit, parseInt(offset))

  const messages = db.prepare(sql).all(...params)
  const total = db.prepare('SELECT COUNT(*) as n FROM messages WHERE campaign_id = ?').get(req.params.id).n
  res.json({ messages, total })
})

module.exports = router
