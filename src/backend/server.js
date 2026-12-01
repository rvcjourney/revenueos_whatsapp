require('dotenv').config()
const express = require('express')
const cors = require('cors')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const multer = require('multer')

const { getDb, getMainDb } = require('./database')
const { isMultiUser, runInWorkspace, dataDir, uploadsDir, uploadsTmpDir, keepWorkspace } = require('./workspace')
const { connectDevice, addSSEClient } = require('./whatsapp')
const { initScheduler } = require('./scheduler')
const { initSync, syncStatus } = require('./supabase-sync')
const {
  getMachineId,
  validateLicenseKey,
  createOTP,
  verifyOTP,
  sendActivationRequestToDeveloper,
} = require('./activation')

const usersRouter = require('./routes/users')
const devicesRouter = require('./routes/devices')
const webhookRouter = require('./webhook')
const contactsRouter = require('./routes/contacts')
const templatesRouter = require('./routes/templates')
const campaignsRouter = require('./routes/campaigns')
const messagesRouter = require('./routes/messages')
const autoreplyRouter = require('./routes/autoreply')
const reportsRouter = require('./routes/reports')
const clientsRouter = require('./routes/clients')

const app = express()
const PORT = process.env.PORT || process.env.BACKEND_PORT || 3001

const SESSION_TTL_DAYS = 30

// DB-backed sessions so app restarts don't log users out
function getSession(token) {
  if (!token) return null
  try {
    const db = getMainDb()
    // Joining users means a deactivated or deleted user is logged out immediately
    const session = db.prepare('SELECT s.* FROM auth_sessions s JOIN users u ON u.id = s.user_id AND u.is_active = 1 WHERE s.token = ?').get(token)
    if (!session) return null
    // Enforce expiry
    if (session.expires_at && new Date(session.expires_at) < new Date()) {
      db.prepare('DELETE FROM auth_sessions WHERE token = ?').run(token)
      return null
    }
    return session
  } catch { return null }
}
function saveSession(token, user) {
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400000).toISOString()
  getMainDb().prepare(
    'INSERT OR REPLACE INTO auth_sessions (token, user_id, name, email, role, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(token, user.userId, user.name, user.email, user.role, expiresAt)
}
function deleteSession(token) {
  try { getMainDb().prepare('DELETE FROM auth_sessions WHERE token = ?').run(token) } catch {}
}

if (!isMultiUser()) uploadsTmpDir() // pre-create the desktop uploads folder

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors())
app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true }))
// Uploaded files. In the web version <img> can't send headers, so the token is a query param
// and each user is served only from their own folder.
app.use('/uploads', (req, res, next) => {
  let dir
  if (isMultiUser()) {
    const session = getSession(String(req.query.token || ''))
    if (!session) return res.sendStatus(401)
    dir = uploadsDir(session.user_id)
    res.setHeader('Content-Security-Policy', 'sandbox')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
  } else {
    dir = uploadsDir()
  }
  express.static(dir, { cacheControl: !isMultiUser() })(req, res, (err) => (err ? next(err) : res.sendStatus(404)))
})

// ─── Auth ─────────────────────────────────────────────────────────────────────
// Public paths (no token required)
app.use('/api', (req, res, next) => {
  const pub =
    req.path === '/health' ||
    req.path === '/app-name' ||
    req.path === '/sse' || // checks its own ?token= below
    req.path === '/webhook' ||
    req.path.startsWith('/v1/integrations/revenueos') || // checks X-RevenueOS-Key
    req.path.startsWith('/activate') ||
    (req.path === '/auth' && (req.method === 'POST' || req.method === 'DELETE')) ||
    (req.path === '/auth/status' && req.method === 'GET') ||
    (req.path === '/auth/signup' && req.method === 'POST')
  if (pub) return next()
  const token = (req.headers['authorization'] || '').replace('Bearer ', '')
  const session = getSession(token)
  if (!token || !session) return res.status(401).json({ error: 'Unauthorized' })
  req.user = { userId: session.user_id, name: session.name, email: session.email, role: session.role }
  if (!isMultiUser()) return next()
  // Web version: users are independent. Each has full control of their own workspace,
  // and there is no managing of other users.
  if (/^\/users(\/|$)/i.test(req.path)) return res.status(404).json({ error: 'Not found' })
  req.user.role = 'admin'
  runInWorkspace(session.user_id, next)
})

// Simple in-memory login rate limiter — max 10 attempts per email per 15 minutes
// Keyed by email (not IP) so localhost users don't all share one counter
const loginAttempts = new Map()
function loginRateLimit(req, res, next) {
  const key = String(req.body?.email || '').trim().toLowerCase() || req.ip || 'unknown'
  const now = Date.now()
  const window = 15 * 60 * 1000 // 15 minutes
  const max = 10
  const entry = loginAttempts.get(key) || { count: 0, reset: now + window }
  if (now > entry.reset) { entry.count = 0; entry.reset = now + window }
  entry.count++
  loginAttempts.set(key, entry)
  if (entry.count > max) {
    const retry = Math.ceil((entry.reset - now) / 1000 / 60)
    return res.status(429).json({ error: `Too many login attempts. Try again in ${retry} min.` })
  }
  next()
}

// OTP request rate limiter — max 3 requests per machine per hour
const otpRequestAttempts = new Map()
function otpRateLimit(req, res, next) {
  const key = req.ip || 'unknown'
  const now = Date.now()
  const window = 60 * 60 * 1000 // 1 hour
  const max = 3
  const entry = otpRequestAttempts.get(key) || { count: 0, reset: now + window }
  if (now > entry.reset) { entry.count = 0; entry.reset = now + window }
  entry.count++
  otpRequestAttempts.set(key, entry)
  if (entry.count > max) {
    return res.status(429).json({ error: 'Too many activation requests. Try again in 1 hour.' })
  }
  next()
}

// POST /api/auth — login with email + password
app.post('/api/auth', loginRateLimit, (req, res) => {
  const { email, password } = req.body
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required' })
  const db = getMainDb()
  const user = db.prepare('SELECT * FROM users WHERE email=?').get(String(email).trim().toLowerCase())
  if (!user) return res.status(401).json({ error: 'Invalid email or password' })

  // Verify using scrypt (new) or legacy SHA-256
  const { verifyPassword, hashPassword } = require('./routes/users')
  if (!verifyPassword(String(password), user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password' })
  }

  // Only reveal the account state to someone who knows the password
  if (!user.is_active)
    return res.status(403).json({ error: 'This account has been deactivated.' })

  // Auto-upgrade legacy SHA-256 hash to scrypt on successful login
  if (!user.password_hash.startsWith('scrypt:')) {
    const upgraded = hashPassword(String(password))
    try { db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(upgraded, user.id) } catch {}
  }

  const token = crypto.randomBytes(32).toString('hex')
  saveSession(token, { userId: user.id, name: user.name, email: user.email, role: user.role })
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: isMultiUser() ? 'user' : user.role } })
})

// ─── Signup (web version only — the desktop build uses license activation) ─────
// SIGNUP_EMAILS=a@x.com,b@x.com limits signup to those emails. Not set = anyone can sign up.
const signupEmails = () => (process.env.SIGNUP_EMAILS || '').toLowerCase().split(',').map((e) => e.trim()).filter(Boolean)

// GET /api/auth/status — public, tells the login screen whether to offer signup
app.get('/api/auth/status', (req, res) => {
  const allowed = signupEmails()
  const isFree = (e) => !getMainDb().prepare('SELECT 1 FROM users WHERE email = ?').get(e)
  const enabled = isMultiUser() && (!allowed.length || allowed.some(isFree))
  const hasUsers = !!getMainDb().prepare('SELECT 1 FROM users WHERE is_active = 1').get()
  res.json({ signupEnabled: enabled, needsSetup: enabled && !hasUsers })
})

// Max 10 signups per IP per hour
const signupAttempts = new Map()
function signupRateLimit(req, res, next) {
  const key = req.ip || 'unknown'
  const now = Date.now()
  const entry = signupAttempts.get(key)
  if (!entry || now > entry.reset) {
    signupAttempts.set(key, { count: 1, reset: now + 60 * 60 * 1000 })
    return next()
  }
  if (++entry.count > 10) return res.status(429).json({ error: 'Too many signups. Try again in 1 hour.' })
  next()
}

// POST /api/auth/signup — creates an independent account with its own private workspace
function validateSignup(req, res, next) {
  if (!isMultiUser()) return res.status(403).json({ error: 'Signup is disabled' })
  const email = String(req.body?.email || '').trim().toLowerCase()
  const password = String(req.body?.password || '')
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email' })
  const allowed = signupEmails()
  if (allowed.length && !allowed.includes(email)) return res.status(403).json({ error: 'Signup is not open for this email' })
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: 'Password must be at least 8 characters' })
  // Signup doesn't ask for a name
  req.signup = { name: email.split('@')[0], email, password }
  next()
}

app.post('/api/auth/signup', validateSignup, signupRateLimit, (req, res) => {
  const { name, email, password } = req.signup
  const { hashPassword } = require('./routes/users')
  const db = getMainDb()
  if (db.prepare('SELECT id FROM users WHERE email=?').get(email))
    return res.status(409).json({ error: 'An account with this email already exists' })

  const id = Number(db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'user')")
    .run(name, email, hashPassword(password)).lastInsertRowid)
  const token = crypto.randomBytes(32).toString('hex')
  saveSession(token, { userId: id, name, email, role: 'user' })
  res.status(201).json({ token, user: { id, name, email, role: 'user' } })
})

// DELETE /api/auth — logout
app.delete('/api/auth', (req, res) => {
  const token = (req.headers['authorization'] || '').replace('Bearer ', '')
  if (token) deleteSession(token)
  res.json({ success: true })
})

// GET /api/auth/me — get current user info
app.get('/api/auth/me', (req, res) => {
  res.json(isMultiUser() ? { ...req.user, role: 'user' } : req.user)
})

// GET /api/app-name — public, used by login screen before auth
app.get('/api/app-name', (req, res) => {
  const db = getMainDb()
  const row = db.prepare("SELECT value FROM settings WHERE key='app_name'").get()
  res.json({ name: row?.value || 'WAMarketer Pro' })
})

// POST /api/auth/change-password — change own password
app.post('/api/auth/change-password', (req, res) => {
  const { current_password, new_password } = req.body
  if (!new_password || String(new_password).length < 4)
    return res.status(400).json({ error: 'Password must be at least 4 characters' })
  const db = getMainDb()
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.userId)
  const { verifyPassword, hashPassword } = require('./routes/users')
  if (!verifyPassword(String(current_password || ''), user.password_hash))
    return res.status(401).json({ error: 'Current password is incorrect' })
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(String(new_password)), req.user.userId)
  res.json({ success: true })
})

// ─── Activation ───────────────────────────────────────────────────────────────

// GET /api/activate/status — check if this machine is activated
app.get('/api/activate/status', (req, res) => {
  if (process.env.SKIP_ACTIVATION === '1') {
    return res.json({ activated: true, machineId: 'docker_bypass' })
  }
  const db = getMainDb()
  const stored = db.prepare("SELECT value FROM settings WHERE key='activated_machine'").get()
  const machineId = getMachineId()
  res.json({ activated: stored?.value === machineId, machineId })
})

// POST /api/activate/key — validate a license key
app.post('/api/activate/key', (req, res) => {
  const { key } = req.body
  if (!key) return res.status(400).json({ error: 'License key is required' })
  const machineId = getMachineId()
  if (!validateLicenseKey(key, machineId))
    return res.status(400).json({ error: 'Invalid license key. This key does not match your machine.' })
  const db = getMainDb()
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('activated_machine', ?)").run(machineId)
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('activation_method', 'key')").run('key')
  res.json({ success: true })
})

// POST /api/activate/otp/request — generate OTP, send to DEVELOPER'S email
app.post('/api/activate/otp/request', otpRateLimit, async (req, res) => {
  const { name, contact } = req.body
  if (!name || String(name).trim().length < 2)
    return res.status(400).json({ error: 'Full name is required' })
  const machineId = getMachineId()
  const otp = createOTP(machineId, { name: String(name).trim(), contact: String(contact || '').trim() })
  try {
    await sendActivationRequestToDeveloper(machineId, { name, contact }, otp)
    res.json({ success: true })
  } catch (e) {
    console.error('[Activation] Email send failed:', e.message)
    res.status(500).json({ error: 'Failed to send activation request. Please contact support directly.' })
  }
})

// POST /api/activate/otp/verify — verify the OTP the developer shared
app.post('/api/activate/otp/verify', (req, res) => {
  const { otp } = req.body
  if (!otp) return res.status(400).json({ error: 'OTP is required' })
  const machineId = getMachineId()
  if (!verifyOTP(machineId, String(otp)))
    return res.status(400).json({ error: 'Invalid or expired code. Please request a new one.' })
  const db = getMainDb()
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('activated_machine', ?)").run(machineId)
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('activation_method', 'otp')").run('otp')
  res.json({ success: true })
})

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/v1/integrations/revenueos', require('./routes/revenueos'))
app.use('/api/users', usersRouter)
app.use('/api/clients', clientsRouter)
app.use('/webhook', webhookRouter)
app.use('/api/devices', devicesRouter)
app.use('/api/contacts', contactsRouter)
app.use('/api/templates', templatesRouter)
app.use('/api/campaigns', campaignsRouter)
app.use('/api/messages', messagesRouter)
app.use('/api/autoreply', autoreplyRouter)
app.use('/api/reports', reportsRouter)

// ─── SSE (real-time events) ────────────────────────────────────────────────
app.get('/api/sse', (req, res) => {
  // EventSource can't set headers, so the session token arrives as a query param.
  // This stream carries device QR codes and incoming messages — never leave it open.
  const session = getSession(String(req.query.token || ''))
  if (!session) return res.status(401).json({ error: 'Unauthorized' })

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()

  res.write('data: {"type":"connected"}\n\n')

  // Heartbeat every 25 s
  const hb = setInterval(() => {
    try { res.write(': heartbeat\n\n') } catch { clearInterval(hb) }
  }, 25000)

  const remove = runInWorkspace(session.user_id, () => addSSEClient(res))

  req.on('close', () => {
    clearInterval(hb)
    remove()
  })
})

// ─── Settings ─────────────────────────────────────────────────────────────────
// Keys that must never be exposed via the public settings API
const SETTINGS_PRIVATE_KEYS = new Set(['pending_otp', 'activated_machine', 'activation_method'])

app.get('/api/settings', (req, res) => {
  const db = getDb()
  const rows = db.prepare('SELECT * FROM settings').all()
  const filtered = rows.filter((r) => !SETTINGS_PRIVATE_KEYS.has(r.key))
  res.json(Object.fromEntries(filtered.map((r) => [r.key, r.value])))
})

app.put('/api/settings', (req, res) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin access required' })
  const db = getDb()
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
  db.exec('BEGIN')
  try {
    for (const [k, v] of Object.entries(req.body)) {
      if (SETTINGS_PRIVATE_KEYS.has(k)) continue // never overwrite sensitive keys via API
      stmt.run(k, String(v))
    }
    db.exec('COMMIT')
    res.json({ success: true })
  } catch (e) {
    db.exec('ROLLBACK')
    res.status(500).json({ error: e.message })
  }
})

app.get('/api/sync/status', (req, res) => res.json(syncStatus(req.user)))

// ─── Dashboard ────────────────────────────────────────────────────────────────
app.get('/api/dashboard', (req, res) => {
  const db = getDb()
  const today = new Date().toISOString().split('T')[0]
  const isAdmin = req.user?.role === 'admin'
  const uid = req.user?.userId

  const q = (sql, ...p) => db.prepare(sql).get(...p).n

  // For staff: filter campaign/contact/message stats to their own data
  const cFilter = isAdmin ? '' : ' AND (created_by = ' + uid + ' OR created_by IS NULL)'
  const mFilter = isAdmin
    ? ''
    : ` AND campaign_id IN (SELECT id FROM campaigns WHERE created_by = ${uid} OR created_by IS NULL)`

  const stats = {
    totalDevices:      isAdmin ? q('SELECT COUNT(*) as n FROM devices') : q('SELECT COUNT(*) as n FROM devices WHERE (created_by = ? OR created_by IS NULL)', uid),
    connectedDevices:  isAdmin ? q("SELECT COUNT(*) as n FROM devices WHERE status='connected'") : q("SELECT COUNT(*) as n FROM devices WHERE status='connected' AND (created_by = ? OR created_by IS NULL)", uid),
    sentToday:         q(`SELECT COUNT(*) as n FROM messages WHERE status='sent' AND DATE(sent_at)=?${mFilter}`, today),
    pendingMessages:   q(`SELECT COUNT(*) as n FROM messages WHERE status='pending'${mFilter}`),
    autoReplyRules:    q('SELECT COUNT(*) as n FROM autoreply_rules WHERE is_active=1'),
    templatesCount:    q('SELECT COUNT(*) as n FROM templates'),
    totalCampaigns:    q(`SELECT COUNT(*) as n FROM campaigns WHERE 1=1${cFilter}`),
    errorCount:        q(`SELECT COUNT(*) as n FROM messages WHERE status='failed'${mFilter}`),
    invalidNumbers:    q(`SELECT COUNT(*) as n FROM messages WHERE status='invalid'${mFilter}`),
    cancelledMessages: q(`SELECT COUNT(*) as n FROM messages WHERE status='cancelled'${mFilter}`),
    notWhatsApp:       q(`SELECT COUNT(*) as n FROM messages WHERE status='not_whatsapp'${mFilter}`),
    pausedCampaigns:   q(`SELECT COUNT(*) as n FROM campaigns WHERE status='paused'${cFilter}`),
    unsubscribers:     q(`SELECT COUNT(*) as n FROM contacts WHERE is_subscribed=0${cFilter}`),
    totalContacts:     q(`SELECT COUNT(*) as n FROM contacts WHERE 1=1${cFilter}`),
    totalClients:      q('SELECT COUNT(*) as n FROM clients'),
    totalReplies:      q(`SELECT COUNT(*) as n FROM received_messages WHERE campaign_id IS NOT NULL${mFilter.replace('campaign_id IN', 'received_messages.campaign_id IN')}`),
    repliesReceivedToday: q(`SELECT COUNT(*) as n FROM received_messages WHERE campaign_id IS NOT NULL AND DATE(received_at)=?${mFilter.replace('campaign_id IN', 'received_messages.campaign_id IN')}`, today),
    apiConfigured:     !!db.prepare("SELECT id FROM api_credentials WHERE phone_number_id IS NOT NULL AND phone_number_id != '' ORDER BY id DESC LIMIT 1").get(),
  }

  const devices = db.prepare('SELECT * FROM devices ORDER BY created_at DESC').all()
  const recentCampaigns = db
    .prepare(
      `SELECT c.*, t.name as template_name, cl.name as client_name FROM campaigns c
       LEFT JOIN templates t ON t.id = c.template_id
       LEFT JOIN clients cl ON cl.id = c.client_id
       WHERE 1=1${cFilter}
       ORDER BY c.created_at DESC LIMIT 8`
    )
    .all()

  // Per-client performance summary (filtered for staff)
  const clientStats = db.prepare(`
    SELECT cl.id, cl.name,
      COUNT(DISTINCT c.id) AS campaigns,
      COALESCE(SUM(c.sent_count), 0) AS sent,
      COALESCE(SUM(c.replied_count), 0) AS replies
    FROM clients cl
    LEFT JOIN campaigns c ON c.client_id = cl.id AND (1=1${cFilter})
    GROUP BY cl.id
    ORDER BY sent DESC
    LIMIT 10
  `).all()

  // 7-day chart
  const chartData = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date()
    d.setDate(d.getDate() - i)
    const ds = d.toISOString().split('T')[0]
    chartData.push({
      date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      sent:   db.prepare(`SELECT COUNT(*) as n FROM messages WHERE status='sent' AND DATE(sent_at)=?${mFilter}`).get(ds).n,
      failed: db.prepare(`SELECT COUNT(*) as n FROM messages WHERE status='failed' AND DATE(created_at)=?${mFilter}`).get(ds).n,
    })
  }

  res.json({ stats, devices, recentCampaigns, chartData, clientStats })
})

// ─── Media Library ────────────────────────────────────────────────────────────
const mediaStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir(req.user.userId)),
  filename: (req, file, cb) => {
    // Keep original name but sanitize spaces/special chars; prefix timestamp only if file already exists
    const ext = path.extname(file.originalname)
    const base = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9._-]/g, '_')
    const name = base + ext
    const dest = path.join(uploadsDir(req.user.userId), name)
    const final = fs.existsSync(dest) ? `${base}_${Date.now()}${ext}` : name
    cb(null, final)
  },
})
const ALLOWED_MEDIA_MIME = new Set([
  'image/jpeg','image/png','image/gif','image/webp',
  'video/mp4','video/3gpp',
  'audio/mpeg','audio/ogg','audio/mp4','audio/aac',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword','application/vnd.ms-excel',
])
const upload = multer({
  storage: mediaStorage,
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_MEDIA_MIME.has(file.mimetype)) return cb(null, true)
    cb(new Error(`File type "${file.mimetype}" is not allowed`))
  },
})

app.post('/api/media/upload', keepWorkspace(upload.single('file')), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' })
  res.json({
    filename: req.file.filename,
    path: `/uploads/${req.file.filename}`,
    originalName: req.file.originalname,
    size: req.file.size,
    mimetype: req.file.mimetype,
  })
})

app.get('/api/media', (req, res) => {
  const UPLOADS_DIR = uploadsDir()
  try {
    const files = fs
      .readdirSync(UPLOADS_DIR)
      .filter((f) => !fs.statSync(path.join(UPLOADS_DIR, f)).isDirectory())
      .map((name) => {
        const s = fs.statSync(path.join(UPLOADS_DIR, name))
        const ext = path.extname(name).toLowerCase()
        const mediaType = ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext)
          ? 'image'
          : ['.mp4', '.mov', '.avi'].includes(ext)
          ? 'video'
          : 'document'
        return { name, path: `/uploads/${name}`, size: s.size, created: s.birthtime, mediaType }
      })
    res.json(files)
  } catch {
    res.json([])
  }
})

app.delete('/api/media/:filename', (req, res) => {
  const UPLOADS_DIR = uploadsDir()
  // Strip any directory components to prevent path traversal
  const safe = path.basename(req.params.filename)
  const filePath = path.join(UPLOADS_DIR, safe)
  if (!filePath.startsWith(UPLOADS_DIR + path.sep) && filePath !== UPLOADS_DIR)
    return res.status(400).json({ error: 'Invalid filename' })
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath)
    res.json({ success: true })
  } else {
    res.status(404).json({ error: 'File not found' })
  }
})

// ─── DB Backup (admin only) ───────────────────────────────────────────────────
app.get('/api/backup', (req, res) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin access required' })
  const dbPath = path.join(dataDir(), 'database.db')
  if (!fs.existsSync(dbPath)) return res.status(404).json({ error: 'Database not found' })
  // Recent writes live in the -wal file until checkpointed; flush them or the backup misses data
  getDb().exec('PRAGMA wal_checkpoint(TRUNCATE)')
  res.download(dbPath, 'wamarketer-backup.db')
})

// ─── Meta API Credentials ─────────────────────────────────────────────────────
app.get('/api/meta/credentials', (req, res) => {
  const db  = getDb()
  const row = db.prepare('SELECT id, phone_number_id, waba_id, webhook_token, business_name, phone_number, created_at FROM api_credentials ORDER BY id DESC LIMIT 1').get()
  res.json(row || {})
})

app.post('/api/meta/credentials', async (req, res) => {
  const { access_token, phone_number_id, waba_id, webhook_token } = req.body
  if (!access_token || !phone_number_id || !waba_id) return res.status(400).json({ error: 'access_token, phone_number_id and waba_id are required' })
  const db = getDb()
  db.prepare('DELETE FROM api_credentials').run()
  db.prepare('INSERT INTO api_credentials (access_token, phone_number_id, waba_id, webhook_token) VALUES (?, ?, ?, ?)').run(access_token, phone_number_id, waba_id, webhook_token || 'wamarketer_webhook_secret_2026')
  res.json({ success: true })
})

app.post('/api/meta/test', async (req, res) => {
  try {
    const { testConnection } = require('./whatsapp-api')
    const data = await testConnection()
    // Update business_name & phone in credentials
    const db = getDb()
    db.prepare('UPDATE api_credentials SET business_name=?, phone_number=? WHERE id=(SELECT MAX(id) FROM api_credentials)')
      .run(data.verified_name || '', data.display_phone_number || '')
    res.json({ success: true, data })
  } catch (e) {
    const msg = e.response?.data?.error?.message || e.message
    res.status(400).json({ error: msg })
  }
})

app.post('/api/meta/send', async (req, res) => {
  const { to, type, message, templateName, languageCode, components, mediaUrl, mediaType, caption } = req.body
  try {
    const api = require('./whatsapp-api')
    let result
    if (type === 'template') result = await api.sendTemplateMessage(to, templateName, languageCode, components)
    else if (type === 'media') result = await api.sendMediaMessage(to, mediaType, mediaUrl, caption)
    else result = await api.sendTextMessage(to, message)
    res.json({ success: true, messageId: result.messages?.[0]?.id })
  } catch (e) {
    const msg = e.response?.data?.error?.message || e.message
    res.status(500).json({ error: msg })
  }
})

// ─── Template API routes ──────────────────────────────────────────────────────
app.get('/api/meta/templates', async (req, res) => {
  try {
    const { syncTemplates, getLocalTemplates } = require('./templates-api')
    if (req.query.sync === '1') await syncTemplates()
    res.json(getLocalTemplates())
  } catch (e) {
    // Fall back to local if Meta call fails
    const { getLocalTemplates } = require('./templates-api')
    res.json(getLocalTemplates())
  }
})

app.post('/api/meta/templates', async (req, res) => {
  try {
    const { createTemplate } = require('./templates-api')
    const result = await createTemplate(req.body)
    res.json({ success: true, id: result.id })
  } catch (e) {
    const msg = e.response?.data?.error?.message || e.message
    res.status(400).json({ error: msg })
  }
})

app.post('/api/meta/templates/sync', async (req, res) => {
  try {
    const { syncTemplates } = require('./templates-api')
    const result = await syncTemplates()
    res.json({ success: true, ...result })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.delete('/api/meta/templates/:name', async (req, res) => {
  try {
    const { deleteTemplate } = require('./templates-api')
    await deleteTemplate(req.params.name)
    res.json({ success: true })
  } catch (e) {
    const msg = e.response?.data?.error?.message || e.message
    res.status(400).json({ error: msg })
  }
})

// ─── Analytics ────────────────────────────────────────────────────────────────
app.get('/api/analytics', (req, res) => {
  const db   = getDb()
  const days  = parseInt(req.query.days || '30')
  const from  = new Date(Date.now() - days * 86400000).toISOString().split('T')[0]
  const today = new Date().toISOString().split('T')[0]

  const dailyRows = db.prepare(`
    SELECT DATE(COALESCE(sent_at, created_at)) as date,
      SUM(CASE WHEN status IN ('sent','delivered','read') THEN 1 ELSE 0 END) as sent,
      SUM(CASE WHEN delivery_status IN ('delivered','read') THEN 1 ELSE 0 END) as delivered,
      SUM(CASE WHEN delivery_status='read' THEN 1 ELSE 0 END) as read,
      SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) as failed
    FROM messages
    WHERE DATE(COALESCE(sent_at, created_at)) BETWEEN ? AND ?
    GROUP BY DATE(COALESCE(sent_at, created_at))
    ORDER BY date ASC
  `).all(from, today)

  const totals = db.prepare(`
    SELECT
      SUM(CASE WHEN status IN ('sent','delivered','read') THEN 1 ELSE 0 END) as total_sent,
      SUM(CASE WHEN delivery_status IN ('delivered','read') THEN 1 ELSE 0 END) as total_delivered,
      SUM(CASE WHEN delivery_status='read' THEN 1 ELSE 0 END) as total_read,
      SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) as total_failed
    FROM messages WHERE DATE(COALESCE(sent_at, created_at)) BETWEEN ? AND ?
  `).get(from, today)

  // Message count by category for period
  const categoryBreakdown = db.prepare(`
    SELECT UPPER(COALESCE(m.campaign_type, c.campaign_type, 'MARKETING')) as name, COUNT(*) as count
    FROM messages m
    LEFT JOIN campaigns c ON c.id = m.campaign_id
    WHERE m.status IN ('sent','delivered','read') AND DATE(m.sent_at) BETWEEN ? AND ?
    GROUP BY name
  `).all(from, today)

  // Top campaigns by sent count
  const topCampaigns = db.prepare(`
    SELECT c.id, c.name, c.device_id, c.campaign_type,
      SUM(CASE WHEN m.status IN ('sent','delivered','read') THEN 1 ELSE 0 END) as sent,
      SUM(CASE WHEN m.delivery_status IN ('delivered','read') THEN 1 ELSE 0 END) as delivered,
      SUM(CASE WHEN m.delivery_status='read' THEN 1 ELSE 0 END) as read
    FROM campaigns c
    JOIN messages m ON m.campaign_id = c.id
    WHERE DATE(m.sent_at) BETWEEN ? AND ?
    GROUP BY c.id
    ORDER BY sent DESC LIMIT 10
  `).all(from, today)

  res.json({
    summary: {
      totalSent:      totals.total_sent      || 0,
      totalDelivered: totals.total_delivered || 0,
      totalRead:      totals.total_read      || 0,
      totalFailed:    totals.total_failed    || 0,
    },
    chartData: dailyRows.map((r) => ({
      date:      r.date,
      sent:      r.sent,
      delivered: r.delivered,
      read:      r.read,
      failed:    r.failed,
    })),
    categoryBreakdown,
    topCampaigns,
  })
})

// ─── Bulk send via Meta API ───────────────────────────────────────────────────
app.post('/api/meta/bulk-send', async (req, res) => {
  const { recipients, templateName, languageCode, components, campaignType, campaignId } = req.body
  if (!recipients?.length || !templateName) return res.status(400).json({ error: 'recipients and templateName required' })

  const db  = getDb()
  const api = require('./whatsapp-api')
  const { broadcastEvent } = require('./whatsapp-sse')

  let sent = 0, failed = 0
  const today = new Date().toISOString().split('T')[0]

  res.json({ success: true, total: recipients.length, message: 'Sending started' })

  // Send in background
  ;(async () => {
    for (const phone of recipients) {
      try {
        const result = await api.sendTemplateMessage(phone, templateName, languageCode || 'en', components || [])
        const waId   = result.messages?.[0]?.id
        db.prepare(`
          INSERT INTO messages (phone_number, message_text, status, sent_at, wa_message_id, delivery_status, campaign_type, campaign_id)
          VALUES (?, ?, 'sent', CURRENT_TIMESTAMP, ?, 'sent', ?, ?)
        `).run(phone, templateName, waId || null, (campaignType || 'MARKETING').toUpperCase(), campaignId || null)
        sent++
      } catch (e) {
        db.prepare(`INSERT INTO messages (phone_number, message_text, status, campaign_type) VALUES (?, ?, 'failed', ?)`)
          .run(phone, templateName, (campaignType || 'MARKETING').toUpperCase())
        failed++
      }
      // Delay between messages to respect rate limits
      await new Promise((r) => setTimeout(r, 300))
    }

    // Update analytics
    db.prepare(`
      INSERT INTO message_analytics (date, total_sent, total_failed, marketing_count)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(date) DO UPDATE SET
        total_sent = total_sent + excluded.total_sent,
        total_failed = total_failed + excluded.total_failed,
        marketing_count = marketing_count + excluded.marketing_count
    `).run(today, sent, failed, campaignType === 'MARKETING' ? sent : 0)

    // Update campaign counters if campaignId was provided
    if (campaignId) {
      try {
        db.prepare('UPDATE campaigns SET sent_count = sent_count + ?, failed_count = failed_count + ? WHERE id = ?')
          .run(sent, failed, campaignId)
      } catch {}
    }

    broadcastEvent('send_complete', { sent, failed, total: recipients.length })
    console.log(`[Meta Bulk] Done: ${sent} sent, ${failed} failed`)
  })()
})

// ─── Health ───────────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }))

// ─── Static frontend (Docker / web hosting mode) ─────────────────────────────
// When running outside Electron, serve the built React app from /dist.
// The catch-all must come AFTER all API routes so it only handles frontend paths.
if (!process.env.ELECTRON_RUN_AS_NODE) {
  const distPath = path.join(__dirname, '../../dist')
  if (fs.existsSync(distPath)) {
    app.use(express.static(distPath))
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/webhook') || req.path.startsWith('/uploads')) {
        return next()
      }
      res.sendFile(path.join(distPath, 'index.html'))
    })
  }
}

// ─── Start ────────────────────────────────────────────────────────────────────
const HOST = process.env.HOST || '127.0.0.1'

async function start() {
  try {
    const db = getMainDb() // init DB + tables

    // Purge expired sessions on startup
    try {
      db.prepare("DELETE FROM auth_sessions WHERE expires_at IS NOT NULL AND expires_at < ?")
        .run(new Date().toISOString())
    } catch {}

    // SKIP_ACTIVATION=1 → pre-mark as activated so the activation screen is bypassed
    if (process.env.SKIP_ACTIVATION === '1') {
      try {
        db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('activated_machine', 'docker_bypass')").run()
      } catch {}
    }

    // Auto-connect previously saved devices
    const connectSavedDevices = () => {
      for (const device of getDb().prepare('SELECT * FROM devices').all()) {
        connectDevice(device.id).catch((e) =>
          console.error(`Auto-connect device ${device.id} failed:`, e.message)
        )
      }
    }
    if (isMultiUser()) {
      const { migrateSharedData, disableDefaultAdmin } = require('./migrate-workspaces')
      migrateSharedData()
      disableDefaultAdmin()
      for (const { id } of db.prepare('SELECT id FROM users WHERE is_active = 1').all()) {
        try { runInWorkspace(id, connectSavedDevices) } catch (e) { console.error(`User ${id} workspace failed:`, e.message) }
      }
    } else {
      connectSavedDevices()
    }

    initScheduler()
    initSync()

    app.listen(PORT, HOST, () => {
      console.log(`WAMarketer Pro API ready on http://${HOST}:${PORT}`)
    })
  } catch (e) {
    console.error('Startup error:', e)
    process.exit(1)
  }
}

// In production/dev: run directly. In tests: require() imports app without calling start().
if (require.main === module) start()
module.exports = { app }
