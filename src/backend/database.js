// Uses Node.js built-in SQLite (node:sqlite) — no native compilation required
// Available in Node.js v22.5+ (experimental) and stable in v24+
const { DatabaseSync } = require('node:sqlite')
const path = require('path')
const fs = require('fs')

const { migrate, createTriggers } = require('./migrations')
const { isMultiUser, currentWorkspace, baseDir, dataDir } = require('./workspace')

const DEFAULT_ADMIN_EMAIL = 'admin@example.com'

let mainDb
const workspaceDbs = new Map() // userId -> DatabaseSync

function open(file, options) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA synchronous = NORMAL')
  initializeSchema(db, options)
  migrate(db, file)
  createTriggers(db)
  return db
}

// Accounts and login sessions. In desktop mode it also holds all app data.
function getMainDb() {
  if (!mainDb) mainDb = open(path.join(baseDir(), 'database.db'), { seedAdmin: !isMultiUser() })
  return mainDb
}

function openWorkspaceDb(userId) {
  let db = workspaceDbs.get(userId)
  if (!db) {
    db = open(path.join(dataDir(userId), 'database.db'), { seedAdmin: false })
    workspaceDbs.set(userId, db)
  }
  return db
}

// App data of the current user (throws in web mode if there is no current user)
function getDb() {
  return isMultiUser() ? openWorkspaceDb(currentWorkspace()) : getMainDb()
}

function initializeSchema(db, { seedAdmin }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone_number TEXT,
      status TEXT DEFAULT 'disconnected',
      session_data TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT,
      phone_number TEXT NOT NULL UNIQUE,
      email TEXT,
      group_tag TEXT,
      is_subscribed INTEGER DEFAULT 1,
      is_valid_whatsapp INTEGER DEFAULT -1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS opt_outs (
      phone_number TEXT PRIMARY KEY,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS contact_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      message_text TEXT NOT NULL,
      media_path TEXT,
      media_type TEXT,
      variables TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      template_id INTEGER,
      device_id INTEGER,
      contact_group TEXT,
      status TEXT DEFAULT 'draft',
      total_contacts INTEGER DEFAULT 0,
      sent_count INTEGER DEFAULT 0,
      failed_count INTEGER DEFAULT 0,
      scheduled_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (template_id) REFERENCES templates(id),
      FOREIGN KEY (device_id) REFERENCES devices(id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER,
      device_id INTEGER,
      contact_id INTEGER,
      phone_number TEXT NOT NULL,
      message_text TEXT,
      media_path TEXT,
      status TEXT DEFAULT 'pending',
      error_reason TEXT,
      sent_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id),
      FOREIGN KEY (device_id) REFERENCES devices(id)
    );

    CREATE TABLE IF NOT EXISTS autoreply_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword TEXT NOT NULL,
      match_type TEXT DEFAULT 'contains',
      reply_message TEXT NOT NULL,
      media_path TEXT,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS welcome_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_text TEXT NOT NULL,
      media_path TEXT,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS received_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER,
      from_number TEXT NOT NULL,
      from_name TEXT,
      message_text TEXT,
      media_path TEXT,
      received_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (device_id) REFERENCES devices(id)
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS known_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone_number TEXT NOT NULL UNIQUE,
      first_seen DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS scheduled_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      campaign_id INTEGER,
      message_text TEXT,
      device_id INTEGER,
      phone_numbers TEXT,
      schedule_type TEXT DEFAULT 'once',
      cron_expr TEXT,
      next_run DATETIME,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      description TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS api_credentials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_token TEXT,
      phone_number_id TEXT,
      waba_id TEXT,
      webhook_token TEXT,
      business_name TEXT,
      phone_number TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS message_analytics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL UNIQUE,
      total_sent INTEGER DEFAULT 0,
      total_delivered INTEGER DEFAULT 0,
      total_read INTEGER DEFAULT 0,
      total_failed INTEGER DEFAULT 0,
      marketing_count INTEGER DEFAULT 0,
      utility_count INTEGER DEFAULT 0,
      authentication_count INTEGER DEFAULT 0,
      service_count INTEGER DEFAULT 0,
      estimated_cost_inr REAL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT DEFAULT 'staff',
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME
    );
  `)

  // Migrate existing tables — add new columns if they don't already exist
  const cols = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name))

  // Ties an account to a RevenueOS project, so RevenueOS can auto-provision and address it by client_reference.
  const userCols = cols('users')
  if (!userCols.has('client_reference')) db.exec('ALTER TABLE users ADD COLUMN client_reference TEXT')

  const deviceCols = cols('devices')
  if (!deviceCols.has('created_by'))       db.exec('ALTER TABLE devices ADD COLUMN created_by INTEGER')
  if (!deviceCols.has('daily_limit'))      db.exec('ALTER TABLE devices ADD COLUMN daily_limit INTEGER DEFAULT 0')

  const campaignCols = cols('campaigns')
  if (!campaignCols.has('client_id'))      db.exec('ALTER TABLE campaigns ADD COLUMN client_id INTEGER')
  if (!campaignCols.has('replied_count'))  db.exec('ALTER TABLE campaigns ADD COLUMN replied_count INTEGER DEFAULT 0')
  if (!campaignCols.has('campaign_type'))  db.exec("ALTER TABLE campaigns ADD COLUMN campaign_type TEXT DEFAULT 'MARKETING'")
  if (!campaignCols.has('created_by'))     db.exec('ALTER TABLE campaigns ADD COLUMN created_by INTEGER')
  if (!campaignCols.has('pause_reason'))   db.exec('ALTER TABLE campaigns ADD COLUMN pause_reason TEXT')
  if (!campaignCols.has('limit_resume_at')) db.exec('ALTER TABLE campaigns ADD COLUMN limit_resume_at DATETIME')

  // Campaigns created through the RevenueOS API
  if (!campaignCols.has('external_ref'))   db.exec('ALTER TABLE campaigns ADD COLUMN external_ref TEXT')
  if (!campaignCols.has('template_text'))  db.exec('ALTER TABLE campaigns ADD COLUMN template_text TEXT')
  if (!campaignCols.has('schedule_json'))  db.exec('ALTER TABLE campaigns ADD COLUMN schedule_json TEXT')
  if (!campaignCols.has('approved_at'))    db.exec('ALTER TABLE campaigns ADD COLUMN approved_at DATETIME')

  const contactCols = cols('contacts')
  if (!contactCols.has('client_id'))       db.exec('ALTER TABLE contacts ADD COLUMN client_id INTEGER')
  if (!contactCols.has('created_by'))      db.exec('ALTER TABLE contacts ADD COLUMN created_by INTEGER')

  const receivedCols = cols('received_messages')
  if (!receivedCols.has('campaign_id'))   db.exec('ALTER TABLE received_messages ADD COLUMN campaign_id INTEGER')
  if (!receivedCols.has('wa_message_id')) db.exec('ALTER TABLE received_messages ADD COLUMN wa_message_id TEXT')

  // New columns for messages table (Meta API tracking)
  const msgCols = cols('messages')
  if (!msgCols.has('wa_message_id'))    db.exec('ALTER TABLE messages ADD COLUMN wa_message_id TEXT')
  if (!msgCols.has('delivery_status'))  db.exec("ALTER TABLE messages ADD COLUMN delivery_status TEXT DEFAULT 'sent'")
  if (!msgCols.has('delivered_at'))     db.exec('ALTER TABLE messages ADD COLUMN delivered_at DATETIME')
  if (!msgCols.has('read_at'))          db.exec('ALTER TABLE messages ADD COLUMN read_at DATETIME')
  if (!msgCols.has('recipient_lid'))    db.exec('ALTER TABLE messages ADD COLUMN recipient_lid TEXT') // receipts.js
  if (!msgCols.has('contact_name'))     db.exec('ALTER TABLE messages ADD COLUMN contact_name TEXT')
  if (!msgCols.has('campaign_type'))    db.exec("ALTER TABLE messages ADD COLUMN campaign_type TEXT DEFAULT 'MARKETING'")

  // New columns for templates table (Meta template management)
  const tplCols = cols('templates')
  if (!tplCols.has('meta_template_name'))   db.exec('ALTER TABLE templates ADD COLUMN meta_template_name TEXT')
  if (!tplCols.has('meta_template_status')) db.exec("ALTER TABLE templates ADD COLUMN meta_template_status TEXT DEFAULT 'APPROVED'")
  if (!tplCols.has('category'))             db.exec("ALTER TABLE templates ADD COLUMN category TEXT DEFAULT 'MARKETING'")
  if (!tplCols.has('language_code'))        db.exec("ALTER TABLE templates ADD COLUMN language_code TEXT DEFAULT 'en'")
  if (!tplCols.has('header_type'))          db.exec("ALTER TABLE templates ADD COLUMN header_type TEXT DEFAULT 'NONE'")
  if (!tplCols.has('header_content'))       db.exec('ALTER TABLE templates ADD COLUMN header_content TEXT')
  if (!tplCols.has('footer_text'))          db.exec('ALTER TABLE templates ADD COLUMN footer_text TEXT')
  if (!tplCols.has('buttons_json'))         db.exec('ALTER TABLE templates ADD COLUMN buttons_json TEXT')
  if (!tplCols.has('variables_count'))      db.exec('ALTER TABLE templates ADD COLUMN variables_count INTEGER DEFAULT 0')
  if (!tplCols.has('last_synced_at'))       db.exec('ALTER TABLE templates ADD COLUMN last_synced_at DATETIME')
  if (!tplCols.has('created_by'))           db.exec('ALTER TABLE templates ADD COLUMN created_by INTEGER')

  // New columns for contacts table (opt-in tracking)
  const contactCols2 = cols('contacts')
  if (!contactCols2.has('is_opted_in'))    db.exec('ALTER TABLE contacts ADD COLUMN is_opted_in INTEGER DEFAULT 1')
  if (!contactCols2.has('opted_in_at'))    db.exec('ALTER TABLE contacts ADD COLUMN opted_in_at DATETIME')
  if (!contactCols2.has('opted_out_at'))   db.exec('ALTER TABLE contacts ADD COLUMN opted_out_at DATETIME')
  if (!contactCols2.has('opt_in_source'))  db.exec("ALTER TABLE contacts ADD COLUMN opt_in_source TEXT DEFAULT 'import'")
  if (!contactCols2.has('city'))           db.exec('ALTER TABLE contacts ADD COLUMN city TEXT')
  if (!contactCols2.has('custom'))         db.exec('ALTER TABLE contacts ADD COLUMN custom TEXT')

  // Migrate auth_sessions — add expires_at if missing
  const sessionCols = cols('auth_sessions')
  if (!sessionCols.has('expires_at')) db.exec('ALTER TABLE auth_sessions ADD COLUMN expires_at DATETIME')

  // Assign all existing NULL created_by records to the first admin user
  // so staff users don't see old data that predates per-user isolation
  const adminUser = db.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id ASC LIMIT 1").get()
  if (adminUser) {
    db.prepare('UPDATE devices   SET created_by = ? WHERE created_by IS NULL').run(adminUser.id)
    db.prepare('UPDATE campaigns SET created_by = ? WHERE created_by IS NULL').run(adminUser.id)
    db.prepare('UPDATE contacts  SET created_by = ? WHERE created_by IS NULL').run(adminUser.id)
    db.prepare('UPDATE templates SET created_by = ? WHERE created_by IS NULL').run(adminUser.id)
  }

  // Performance indexes — CREATE INDEX IF NOT EXISTS is safe to run repeatedly
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_contacts_group_tag     ON contacts(group_tag);
    CREATE INDEX IF NOT EXISTS idx_contacts_subscribed    ON contacts(is_subscribed);
    CREATE INDEX IF NOT EXISTS idx_contacts_phone         ON contacts(phone_number);
    CREATE INDEX IF NOT EXISTS idx_messages_campaign_id   ON messages(campaign_id);
    CREATE INDEX IF NOT EXISTS idx_messages_status        ON messages(status);
    CREATE INDEX IF NOT EXISTS idx_messages_wa_id         ON messages(wa_message_id);
    CREATE INDEX IF NOT EXISTS idx_messages_lid           ON messages(recipient_lid);
    CREATE INDEX IF NOT EXISTS idx_received_from          ON received_messages(from_number);
    CREATE INDEX IF NOT EXISTS idx_received_campaign      ON received_messages(campaign_id);
    CREATE INDEX IF NOT EXISTS idx_campaigns_status       ON campaigns(status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_campaigns_external_ref ON campaigns(external_ref) WHERE external_ref IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_campaigns_client       ON campaigns(client_id);
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user     ON auth_sessions(user_id);
  `)

  // Insert default settings using a transaction
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
  const defaults = [
    ['app_name', 'WAMarketer Pro'],
    ['default_delay_min', '8'],
    ['default_delay_max', '25'],
    ['break_every', '25'],
    ['break_min_minutes', '3'],
    ['break_max_minutes', '8'],
    ['daily_limit', '50'],
    ['send_hours_enabled', '0'],
    ['send_hours_start', '09:00'],
    ['send_hours_end', '20:00'],
    ['send_timezone', ''],
    ['reply_typing', '1'],
    ['auto_retry', '1'],
    ['notifications_enabled', '1'],
    ['default_device_id', ''],
  ]
  db.exec('BEGIN')
  try {
    for (const [key, value] of defaults) insertSetting.run(key, value)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }

  // Create default admin user if no users exist
  const userCount = db.prepare('SELECT COUNT(*) as n FROM users').get().n
  if (seedAdmin && userCount === 0) {
    const crypto = require('crypto')
    const defaultHash = crypto.createHash('sha256').update('admin123').digest('hex')
    db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'admin')")
      .run('Admin', DEFAULT_ADMIN_EMAIL, defaultHash)
  }
}

module.exports = { getDb, getMainDb, openWorkspaceDb, DEFAULT_ADMIN_EMAIL }
