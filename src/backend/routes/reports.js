const express = require('express')
const router = express.Router()
const { getDb } = require('../database')

function userFilter(req) {
  return req.user?.role === 'admin' ? null : req.user?.userId
}

// GET summary across all campaigns
router.get('/summary', (req, res) => {
  const db = getDb()
  const { from, to, client_id } = req.query
  const uf = userFilter(req)

  let campaignSql = `
    SELECT c.*, cl.name AS client_name,
      COUNT(m.id) AS total_messages,
      SUM(CASE WHEN m.status='sent' THEN 1 ELSE 0 END) AS sent,
      SUM(CASE WHEN m.status='failed' THEN 1 ELSE 0 END) AS failed,
      SUM(CASE WHEN m.status='pending' THEN 1 ELSE 0 END) AS pending,
      c.replied_count AS replies
    FROM campaigns c
    LEFT JOIN messages m ON m.campaign_id = c.id
    LEFT JOIN clients cl ON cl.id = c.client_id
  `
  const cParams = []
  const cConds = []
  if (client_id) { cConds.push('c.client_id = ?'); cParams.push(client_id) }
  if (uf)        { cConds.push('(c.created_by = ? OR c.created_by IS NULL)'); cParams.push(uf) }
  if (cConds.length) campaignSql += ' WHERE ' + cConds.join(' AND ')
  campaignSql += ' GROUP BY c.id ORDER BY c.created_at DESC'

  const campaigns = db.prepare(campaignSql).all(...cParams)

  // Summary stats filtered to user's campaigns
  const campaignIds = campaigns.map((c) => c.id)
  let summary = []
  if (campaignIds.length) {
    const placeholders = campaignIds.map(() => '?').join(',')
    summary = db.prepare(
      `SELECT status, COUNT(*) as count FROM messages WHERE campaign_id IN (${placeholders}) GROUP BY status`
    ).all(...campaignIds)
  }

  res.json({ summary, campaigns })
})

// GET single campaign report
router.get('/campaign/:id', (req, res) => {
  const db = getDb()
  const uf = userFilter(req)
  const campaign = db.prepare(`
    SELECT c.*, cl.name AS client_name
    FROM campaigns c LEFT JOIN clients cl ON cl.id = c.client_id
    WHERE c.id = ?
  `).get(req.params.id)
  if (!campaign) return res.status(404).json({ error: 'Not found' })
  if (uf && campaign.created_by !== null && campaign.created_by !== uf)
    return res.status(403).json({ error: 'Access denied' })

  const stats = db.prepare(
    'SELECT status, COUNT(*) as count FROM messages WHERE campaign_id = ? GROUP BY status'
  ).all(req.params.id)

  const messages = db.prepare(
    'SELECT m.*, c.name AS contact_name FROM messages m LEFT JOIN contacts c ON c.phone_number = m.phone_number WHERE m.campaign_id = ? ORDER BY m.id ASC'
  ).all(req.params.id)

  // Replies received for this campaign
  const replies = db.prepare(
    'SELECT * FROM received_messages WHERE campaign_id = ? ORDER BY received_at DESC'
  ).all(req.params.id)

  res.json({
    campaign,
    stats: { ...Object.fromEntries(stats.map((s) => [s.status, s.count])), replies: replies.length },
    messages,
    replies,
  })
})

// GET export campaign CSV
router.get('/export/:campaignId', (req, res) => {
  const db = getDb()
  const messages = db.prepare(`
    SELECT m.*, c.name AS contact_name
    FROM messages m
    LEFT JOIN contacts c ON c.phone_number = m.phone_number
    WHERE m.campaign_id = ?
    ORDER BY m.id ASC
  `).all(req.params.campaignId)

  const header = 'phone_number,contact_name,status,error_reason,sent_at,created_at'
  const rows = messages.map(
    (m) =>
      `"${m.phone_number}","${m.contact_name || ''}","${m.status}","${m.error_reason || ''}","${m.sent_at || ''}","${m.created_at}"`
  )
  const csv = [header, ...rows].join('\n')

  res.setHeader('Content-Type', 'text/csv')
  res.setHeader('Content-Disposition', `attachment; filename=campaign-${req.params.campaignId}.csv`)
  res.send(csv)
})

// GET per-client reply summary
router.get('/client-replies', (req, res) => {
  const db = getDb()
  const clientReplies = db.prepare(`
    SELECT cl.id, cl.name AS client_name,
      COUNT(DISTINCT c.id) AS campaigns,
      COALESCE(SUM(c.sent_count), 0) AS sent,
      COALESCE(SUM(c.replied_count), 0) AS replies,
      COUNT(r.id) AS reply_messages
    FROM clients cl
    LEFT JOIN campaigns c ON c.client_id = cl.id
    LEFT JOIN received_messages r ON r.campaign_id = c.id
    GROUP BY cl.id
    ORDER BY replies DESC
  `).all()

  // Recent replies per client (last 5 each)
  const recentReplies = db.prepare(`
    SELECT r.*, c.name AS campaign_name, cl.name AS client_name
    FROM received_messages r
    JOIN campaigns c ON c.id = r.campaign_id
    JOIN clients cl ON cl.id = c.client_id
    ORDER BY r.received_at DESC
    LIMIT 50
  `).all()

  res.json({ clientReplies, recentReplies })
})

// GET daily stats for charting
router.get('/daily', (req, res) => {
  const db = getDb()
  const { days = 7 } = req.query
  const result = []
  for (let i = parseInt(days) - 1; i >= 0; i--) {
    const d = new Date()
    d.setDate(d.getDate() - i)
    const ds = d.toISOString().split('T')[0]
    result.push({
      date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      sent: db.prepare("SELECT COUNT(*) as n FROM messages WHERE status='sent' AND DATE(sent_at)=?").get(ds).n,
      failed: db.prepare("SELECT COUNT(*) as n FROM messages WHERE status IN ('failed','not_whatsapp','invalid') AND DATE(created_at)=?").get(ds).n,
    })
  }
  res.json(result)
})

module.exports = router
