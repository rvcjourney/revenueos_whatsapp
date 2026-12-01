/**
 * One-time move from the shared database to per-user workspaces (web version).
 * Existing shared data is copied to the account owner; the originals are left in place.
 */
const path = require('path')
const fs = require('fs')
const { getMainDb, openWorkspaceDb, DEFAULT_ADMIN_EMAIL } = require('./database')
const { baseDir, dataDir } = require('./workspace')

const DATA_TABLES = [
  'devices', 'contacts', 'contact_groups', 'templates', 'campaigns', 'messages', 'autoreply_rules',
  'welcome_messages', 'received_messages', 'known_contacts', 'scheduled_jobs', 'clients', 'api_credentials',
]

function migrateSharedData() {
  const db = getMainDb()
  if (db.prepare("SELECT 1 FROM settings WHERE key='workspaces_migrated'").get()) return

  const hasData = DATA_TABLES.some((t) => db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get())
  if (hasData) {
    // Prefer a real signed-up admin over the seeded default account
    const owner = db.prepare(
      "SELECT id FROM users WHERE is_active=1 AND role='admin' ORDER BY (email = ?) ASC, id ASC LIMIT 1"
    ).get(DEFAULT_ADMIN_EMAIL)
    if (!owner) {
      console.warn('[Workspaces] Shared data found but no active admin owns it; nothing was moved')
      return
    }
    const dir = dataDir(owner.id)
    const target = path.join(dir, 'database.db')
    if (!fs.existsSync(target)) {
      fs.mkdirSync(dir, { recursive: true })
      for (const sub of ['uploads', 'sessions']) {
        const from = path.join(baseDir(), sub)
        if (fs.existsSync(from)) fs.cpSync(from, path.join(dir, sub), { recursive: true })
      }
      db.prepare('VACUUM INTO ?').run(target)
      const ws = openWorkspaceDb(owner.id)
      ws.exec(`
        DELETE FROM auth_sessions;
        DELETE FROM users;
        DELETE FROM settings WHERE key IN ('pending_otp', 'activated_machine', 'activation_method');
      `)
      console.log(`[Workspaces] Copied existing data to user ${owner.id}`)
    }
  }
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('workspaces_migrated', '1')").run()
}

// The seeded account's password is public knowledge. Switch it off unless it owns data.
function disableDefaultAdmin() {
  const db = getMainDb()
  const user = db.prepare('SELECT * FROM users WHERE email = ? AND is_active = 1').get(DEFAULT_ADMIN_EMAIL)
  if (!user || fs.existsSync(path.join(dataDir(user.id), 'database.db'))) return
  const { verifyPassword } = require('./routes/users')
  if (!verifyPassword('admin123', user.password_hash)) return
  db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(user.id)
  db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(user.id)
}

module.exports = { migrateSharedData, disableDefaultAdmin }
