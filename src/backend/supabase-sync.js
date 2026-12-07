/**
 * Copies each linked account's data to the whatsapp_* tables in Supabase.
 *
 * The local database stays the source of truth: triggers note every change in sync_outbox and a
 * worker copies the rows, so an unreachable Supabase only delays the copy. Logins, sessions,
 * credentials and media files are never copied.
 *
 *   SUPABASE_SYNC=1                                 on/off (docker-compose sets it)
 *   SUPABASE_DB_URL=postgresql://whatsapp_app...    limited login, whatsapp_* tables only
 *   SUPABASE_PROJECTS=me@site.com=project-key,...   which account belongs to which project
 */
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { getDb, getMainDb } = require('./database')
const { isMultiUser, runInWorkspace } = require('./workspace')
const { OPT_OUT } = require('./pacing')

const INTERVAL_MS = 10000
const BATCH = 500
const BATCHES_PER_RUN = 20

// SQLite stores UTC without a zone
function time(v) {
  if (!v) return null
  const s = String(v)
  const bare = /^\d{4}-\d\d-\d\d \d\d:\d\d/.test(s) && !/(Z|[+-]\d\d:?\d\d)$/.test(s)
  const d = new Date(bare ? s.replace(' ', 'T') + 'Z' : s)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
const str = (v) => (v === null || v === undefined ? null : String(v).replace(/\0/g, '')) // Postgres rejects NUL

function deliveryStatus(m) {
  if (['failed', 'invalid', 'not_whatsapp'].includes(m.status)) return 'failed'
  if (!['sent', 'delivered', 'read'].includes(m.status)) return null
  if (['delivered', 'read'].includes(m.status)) return m.status
  return ['delivered', 'read', 'failed'].includes(m.delivery_status) ? m.delivery_status : 'sent'
}

// local table -> remote table, key column, and how a row is copied.
// reply_type and next_action belong to the RevenueOS Brain and are never written here.
const TABLES = {
  devices: {
    remote: 'whatsapp_devices', key: 'id',
    row: (d) => ({ name: str(d.name), phone: str(d.phone_number), status: str(d.status), daily_limit: d.daily_limit, created_at: time(d.created_at) }),
  },
  contacts: {
    remote: 'whatsapp_contacts', key: 'id',
    row: (c) => ({
      name: str(c.name), phone: str(c.phone_number), email: str(c.email), city: str(c.city), custom: str(c.custom),
      group_tag: str(c.group_tag), is_subscribed: c.is_subscribed !== 0, created_at: time(c.created_at),
    }),
  },
  templates: {
    remote: 'whatsapp_templates', key: 'id',
    row: (t) => ({ name: str(t.name), message_text: str(t.message_text), media_type: str(t.media_type), created_at: time(t.created_at) }),
  },
  campaigns: {
    remote: 'whatsapp_campaigns', key: 'id',
    row: (c) => ({
      reference: str(c.external_ref), name: str(c.name), template_local_id: str(c.template_id), device_local_id: str(c.device_id), status: str(c.status),
      pause_reason: str(c.pause_reason), total_contacts: c.total_contacts, sent_count: c.sent_count, failed_count: c.failed_count,
      replied_count: c.replied_count, scheduled_at: time(c.scheduled_at), created_at: time(c.created_at),
    }),
  },
  messages: {
    remote: 'whatsapp_messages', key: 'id',
    select: `SELECT m.*, COALESCE(m.contact_name, c.name) AS contact_name, COALESCE(t.name, k.template_text) AS template, t.message_text AS template_text,
      (SELECT r.message_text FROM received_messages r
       WHERE r.from_number = m.phone_number AND m.sent_at IS NOT NULL AND r.received_at >= m.sent_at
         AND NOT EXISTS (SELECT 1 FROM messages n WHERE n.phone_number = m.phone_number AND n.id > m.id
           AND n.sent_at IS NOT NULL AND n.sent_at <= r.received_at)
       ORDER BY r.id DESC LIMIT 1) AS reply_text
      FROM messages m LEFT JOIN contacts c ON c.phone_number = m.phone_number
      LEFT JOIN campaigns k ON k.id = m.campaign_id LEFT JOIN templates t ON t.id = k.template_id WHERE m.id = ?`,
    keep: ['reply_text'], // an earlier reply stays if the local inbox is cleared
    row: (m, source) => ({
      message_id: `${source}:${m.id}`, wa_message_id: str(m.wa_message_id), campaign_local_id: str(m.campaign_id),
      device_local_id: str(m.device_id), contact_name: str(m.contact_name), phone: str(m.phone_number),
      message_text: str(m.message_text || m.template_text), template: str(m.template), status: str(m.status),
      error_reason: str(m.error_reason), delivery_status: deliveryStatus(m), sent_at: time(m.sent_at),
      delivered_at: time(m.delivered_at), read_at: time(m.read_at), reply_text: str(m.reply_text), created_at: time(m.created_at),
    }),
  },
  received_messages: {
    remote: 'whatsapp_inbound_messages', key: 'id',
    row: (r) => ({
      wa_message_id: str(r.wa_message_id), device_local_id: str(r.device_id), campaign_local_id: str(r.campaign_id),
      phone: str(r.from_number), contact_name: str(r.from_name), inbound_text: str(r.message_text),
      is_stop: OPT_OUT.test(r.message_text || ''), received_at: time(r.received_at),
    }),
  },
  opt_outs: {
    remote: 'whatsapp_opt_outs', key: 'phone_number',
    row: (o) => ({ phone: str(o.phone_number), created_at: time(o.created_at) }),
  },
}

const PROJECT_KEY = /^[a-z0-9][a-z0-9_-]{0,118}$/i

function projects() {
  const map = new Map()
  for (const part of (process.env.SUPABASE_PROJECTS || '').split(',')) {
    const at = part.lastIndexOf('=')
    const ref = part.slice(at + 1).trim()
    if (at > 0 && PROJECT_KEY.test(ref)) map.set(part.slice(0, at).trim().toLowerCase(), ref)
  }
  return map
}

const isEnabled = () => isMultiUser() && process.env.SUPABASE_SYNC === '1' && !!process.env.SUPABASE_DB_URL

// Start tracking changes. The first time (or when the project changes) everything is queued once.
function prepare(db, ref) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, row_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sync_state (key TEXT PRIMARY KEY, value TEXT);
  `)
  const get = (k) => db.prepare('SELECT value FROM sync_state WHERE key = ?').get(k)?.value
  const set = (k, v) => db.prepare(
    'INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v)

  if (!get('source_id')) set('source_id', crypto.randomUUID())
  if (get('client_reference') !== ref) {
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const [tbl, { key }] of Object.entries(TABLES)) {
        for (const [event, r] of [['INSERT', 'NEW'], ['UPDATE', 'NEW'], ['DELETE', 'OLD']]) {
          db.exec(`CREATE TRIGGER IF NOT EXISTS sync_${tbl}_${event.toLowerCase()} AFTER ${event} ON ${tbl}
            BEGIN INSERT INTO sync_outbox (tbl, row_id) VALUES ('${tbl}', ${r}.${key}); END`)
        }
        db.exec(`INSERT INTO sync_outbox (tbl, row_id) SELECT '${tbl}', ${key} FROM ${tbl}`)
      }
      // A reply also changes the message it answers
      db.exec(`CREATE TRIGGER IF NOT EXISTS sync_reply AFTER INSERT ON received_messages BEGIN
        INSERT INTO sync_outbox (tbl, row_id) SELECT 'messages', id FROM messages
          WHERE phone_number = NEW.from_number AND sent_at IS NOT NULL ORDER BY id DESC LIMIT 1; END`)
      set('client_reference', ref)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  return get('source_id')
}

async function upsert(client, t, rows) {
  const cols = Object.keys(rows[0])
  const ids = ['client_reference', 'source_id', 'local_id']
  const updates = cols.filter((c) => !ids.includes(c)).map((c) =>
    t.keep?.includes(c) ? `${c} = COALESCE(excluded.${c}, ${t.remote}.${c})` : `${c} = excluded.${c}`)
  await client.query(
    `INSERT INTO public.${t.remote} (${cols.join(', ')}) SELECT ${cols.join(', ')}
     FROM jsonb_populate_recordset(NULL::public.${t.remote}, $1::jsonb)
     ON CONFLICT (${ids.join(', ')}) DO UPDATE SET ${updates.join(', ')}, synced_at = now()`,
    [JSON.stringify(rows)])
}

// Bad data (SQLSTATE class 22/23) in one row must not block the others
async function upsertSafely(client, t, rows) {
  await client.query('SAVEPOINT s')
  try {
    await upsert(client, t, rows)
    await client.query('RELEASE SAVEPOINT s')
  } catch (e) {
    if (!/^2[23]/.test(e.code || '')) throw e
    await client.query('ROLLBACK TO SAVEPOINT s')
    if (rows.length === 1) return console.error(`[Sync] Skipped ${t.remote} row ${rows[0].local_id}: ${e.message}`)
    const half = rows.length >> 1
    await upsertSafely(client, t, rows.slice(0, half))
    await upsertSafely(client, t, rows.slice(half))
  }
}

// Copies one batch; returns how many queue entries it handled
async function syncBatch(db, pool, ref, source) {
  const queue = db.prepare('SELECT * FROM sync_outbox ORDER BY id LIMIT ?').all(BATCH)
  if (!queue.length) return 0
  const last = queue[queue.length - 1].id

  const work = {}
  for (const q of queue) (work[q.tbl] ||= new Set()).add(q.row_id)
  const base = { client_reference: ref, source_id: source }

  const client = await pool.connect()
  let broken
  try {
    await client.query('BEGIN')
    await client.query("SELECT set_config('app.client_reference', $1, true)", [ref]) // row-level security
    for (const [tbl, ids] of Object.entries(work)) {
      const t = TABLES[tbl]
      if (!t) continue
      const find = db.prepare(t.select || `SELECT * FROM ${tbl} WHERE ${t.key} = ?`)
      const rows = []
      const gone = []
      for (const id of ids) {
        const r = find.get(t.key === 'id' ? Number(id) : id)
        if (r) rows.push({ ...base, local_id: String(id), ...t.row(r, source) })
        else gone.push(String(id))
      }
      if (rows.length) await upsertSafely(client, t, rows)
      if (gone.length) await client.query(
        `DELETE FROM public.${t.remote} WHERE client_reference = $1 AND source_id = $2 AND local_id = ANY($3)`, [ref, source, gone])
    }
    await client.query('COMMIT')
  } catch (e) {
    broken = e
    try { await client.query('ROLLBACK') } catch {}
    throw e
  } finally {
    client.release(broken)
  }
  db.prepare('DELETE FROM sync_outbox WHERE id <= ?').run(last)
  return queue.length
}

const state = new Map() // userId -> { lastSyncAt, lastError }

async function syncUser(pool, userId, ref) {
  await runInWorkspace(userId, async () => {
    const s = state.get(userId) || {}
    state.set(userId, s)
    try {
      const db = getDb()
      const source = prepare(db, ref)
      for (let i = 0; i < BATCHES_PER_RUN; i++) if ((await syncBatch(db, pool, ref, source)) < BATCH) break
      s.lastSyncAt = new Date().toISOString()
      s.lastError = null
    } catch (e) {
      if (s.lastError !== e.message) console.error(`[Sync] User ${userId}: ${e.message}`)
      s.lastError = e.message
    }
  })
}

async function syncAll(pool) {
  const map = projects()
  for (const u of getMainDb().prepare('SELECT id, email, client_reference FROM users WHERE is_active = 1').all()) {
    // The account's own client_reference (auto-provisioned) wins; fall back to the SUPABASE_PROJECTS env map.
    const ref = (u.client_reference && String(u.client_reference).trim()) || map.get(String(u.email).toLowerCase())
    if (ref && PROJECT_KEY.test(ref)) await syncUser(pool, u.id, ref)
  }
}

function createPool() {
  const { Pool } = require('pg')
  const url = new URL(process.env.SUPABASE_DB_URL)
  const pool = new Pool({
    host: url.hostname, port: Number(url.port) || 5432, database: url.pathname.slice(1) || 'postgres',
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    ssl: { ca: fs.readFileSync(path.join(__dirname, 'supabase-ca.crt'), 'utf8') },
    max: 2, connectionTimeoutMillis: 15000, query_timeout: 60000, idleTimeoutMillis: 30000,
  })
  pool.on('error', (e) => console.error('[Sync] Connection lost:', e.message)) // retried on the next run
  return pool
}

let connection = { ok: null, error: null }

function initSync() {
  if (!isEnabled()) return
  let pool
  try {
    pool = createPool()
  } catch (e) {
    return console.error('[Sync] Not started, check SUPABASE_DB_URL')
  }
  const run = async () => {
    try {
      await pool.query('SELECT 1')
      if (connection.ok !== true) console.log('[Sync] Connected to Supabase')
      connection = { ok: true, error: null }
      await syncAll(pool)
    } catch (e) {
      if (connection.error !== e.message) console.error('[Sync] Cannot reach Supabase:', e.message)
      connection = { ok: false, error: e.message }
    }
    setTimeout(run, INTERVAL_MS).unref()
  }
  run()
}

// For the current user. Error details stay in the server log.
function syncStatus(user) {
  if (!isEnabled()) return { enabled: false }
  const row = user?.userId ? getMainDb().prepare('SELECT client_reference FROM users WHERE id = ?').get(user.userId) : null
  const ref = (row?.client_reference && String(row.client_reference).trim())
    || projects().get(String(user?.email || '').toLowerCase()) || null
  let pending = 0
  if (ref) try { pending = getDb().prepare('SELECT COUNT(*) AS n FROM (SELECT DISTINCT tbl, row_id FROM sync_outbox)').get().n } catch {}
  const s = state.get(user?.userId) || {}
  return {
    enabled: true, connected: connection.ok === true, project: ref, pending,
    lastSyncAt: s.lastSyncAt || null, failing: connection.ok === false || !!s.lastError,
  }
}

module.exports = { PROJECT_KEY, initSync, syncStatus, prepare, syncBatch, syncUser, createPool, projects, deliveryStatus, time, TABLES }
