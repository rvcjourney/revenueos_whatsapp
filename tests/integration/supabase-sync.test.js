/**
 * Copying to Supabase, with a fake Postgres.
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_sync_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

const { getDb } = require('../../src/backend/database')
const { prepare, syncBatch, projects, deliveryStatus, time } = require('../../src/backend/supabase-sync')

const db = getDb()
const queued = () => db.prepare('SELECT COUNT(*) n FROM sync_outbox').get().n

function fakePool(fail) {
  const calls = []
  const client = {
    query: async (sql, params) => {
      if (fail) { const e = fail(sql, params); if (e) throw e }
      calls.push({ sql, params })
      return { rows: [] }
    },
    release() {},
  }
  const upserts = (t) => calls.filter((c) => c.sql.includes(`INSERT INTO public.${t} `)).flatMap((c) => JSON.parse(c.params[0]))
  return { connect: async () => client, calls, upserts }
}

let source
beforeAll(() => {
  db.exec("INSERT INTO contacts (name, phone_number, city) VALUES ('Asha', '919876543210', 'Pune')")
  source = prepare(db, 'proj-1')
})
afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })

test('existing data is queued once and copied with its project', async () => {
  expect(prepare(db, 'proj-1')).toBe(source)
  const pool = fakePool()
  await syncBatch(db, pool, 'proj-1', source)
  expect(pool.upserts('whatsapp_contacts')).toEqual([expect.objectContaining({
    client_reference: 'proj-1', source_id: source, name: 'Asha', phone: '919876543210', city: 'Pune', is_subscribed: true,
  })])
  expect(pool.calls.find((c) => c.sql.includes('app.client_reference')).params).toEqual(['proj-1'])
  expect(queued()).toBe(0)
})

test('STOP, replies and deletes are copied', async () => {
  db.exec(`INSERT INTO messages (phone_number, message_text, status, sent_at) VALUES ('919876543210', 'Hi', 'sent', '2026-01-01 10:00:00');
    INSERT INTO received_messages (from_number, message_text, received_at) VALUES ('919876543210', 'Stop', '2026-01-01 10:05:00');
    UPDATE contacts SET is_subscribed = 0; DELETE FROM contacts`)
  const pool = fakePool()
  await syncBatch(db, pool, 'proj-1', source)
  expect(pool.upserts('whatsapp_messages')[0]).toMatchObject({ reply_text: 'Stop', delivery_status: 'sent', sent_at: '2026-01-01T10:00:00.000Z' })
  expect(pool.upserts('whatsapp_messages')[0]).not.toHaveProperty('reply_type')
  expect(pool.upserts('whatsapp_messages')[0]).not.toHaveProperty('next_action')
  expect(pool.upserts('whatsapp_inbound_messages')[0]).toMatchObject({ is_stop: true })
  expect(pool.upserts('whatsapp_opt_outs')[0]).toMatchObject({ phone: '919876543210' })
  const del = pool.calls.find((c) => c.sql.startsWith('DELETE FROM public.whatsapp_contacts'))
  expect(del.params).toEqual(['proj-1', source, ['1']])
})

test('nothing is lost while Supabase is unreachable', async () => {
  db.exec("INSERT INTO templates (name, message_text) VALUES ('T', 'x')")
  await expect(syncBatch(db, fakePool(() => new Error('offline')), 'proj-1', source)).rejects.toThrow('offline')
  expect(queued()).toBe(1)
  const pool = fakePool()
  await syncBatch(db, pool, 'proj-1', source)
  expect(pool.upserts('whatsapp_templates')).toHaveLength(1)
})

test('one bad row does not block the others', async () => {
  const quiet = jest.spyOn(console, 'error').mockImplementation(() => {})
  for (const n of ['a', 'BAD', 'c']) db.prepare('INSERT INTO templates (name, message_text) VALUES (?, ?)').run(n, 'x')
  const pool = fakePool((sql, p) => (/INSERT INTO public/.test(sql) && p[0].includes('BAD') ? Object.assign(new Error('x'), { code: '22P05' }) : null))
  await syncBatch(db, pool, 'proj-1', source)
  expect(pool.upserts('whatsapp_templates').map((t) => t.name).sort()).toEqual(['a', 'c'])
  expect(queued()).toBe(0)
  quiet.mockRestore()
})

test('a changed project is copied in full', () => {
  prepare(db, 'proj-2')
  expect(queued()).toBeGreaterThan(0)
})

test('settings and values', () => {
  process.env.SUPABASE_PROJECTS = 'Me@x.com=proj-1, a+b=c@x.com=p2, bad, x@y.z=no spaces!'
  expect([...projects()]).toEqual([['me@x.com', 'proj-1'], ['a+b=c@x.com', 'p2']])
  expect(deliveryStatus({ status: 'pending', delivery_status: 'sent' })).toBe(null)
  expect(deliveryStatus({ status: 'not_whatsapp', delivery_status: 'sent' })).toBe('failed')
  expect(deliveryStatus({ status: 'sent', delivery_status: 'read' })).toBe('read')
  expect(time('2026-01-01 10:00:00')).toBe('2026-01-01T10:00:00.000Z')
  expect(time('nonsense')).toBe(null)
})
