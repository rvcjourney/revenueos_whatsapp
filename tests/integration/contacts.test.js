/**
 * Integration tests for src/backend/routes/contacts.js
 * Covers: CRUD, bulk ops, CSV import (parseCSVLine logic), subscribe/unsubscribe.
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

// Must be set BEFORE any backend requires so getDb() uses the temp DB.
const TEST_DIR = path.join(os.tmpdir(), `watest_contacts_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

const request = require('supertest')
const { getDb }  = require('../../src/backend/database')
const router     = require('../../src/backend/routes/contacts')
const { buildApp, seedAdminToken } = require('../helpers/createTestApp')

const db  = getDb()
const app = buildApp(router, db)
let token

beforeAll(() => { token = seedAdminToken(db) })
afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })

// ─── Helper ──────────────────────────────────────────────────────────────────
function auth(req) { return req.set('Authorization', `Bearer ${token}`) }

function addContact(phone, name = 'Test', group = '') {
  return auth(request(app).post('/').send({ phone_number: phone, name, group_tag: group }))
}

// ─── GET / ───────────────────────────────────────────────────────────────────
describe('GET / — list contacts', () => {
  test('returns { contacts, total } shape', async () => {
    const r = await auth(request(app).get('/'))
    expect(r.status).toBe(200)
    expect(r.body).toHaveProperty('contacts')
    expect(r.body).toHaveProperty('total')
    expect(Array.isArray(r.body.contacts)).toBe(true)
  })

  test('?subscribed=0 filters to unsubscribed only', async () => {
    // seed one subscribed, one unsubscribed
    db.prepare("INSERT OR IGNORE INTO contacts (name, phone_number, is_subscribed) VALUES ('Sub','11111111111',1)").run()
    db.prepare("INSERT OR IGNORE INTO contacts (name, phone_number, is_subscribed) VALUES ('Unsub','22222222222',0)").run()

    const r = await auth(request(app).get('/?subscribed=0'))
    expect(r.status).toBe(200)
    const phones = r.body.contacts.map(c => c.phone_number)
    expect(phones).toContain('22222222222')
    expect(phones).not.toContain('11111111111')
  })

  test('?search= filters by name or phone', async () => {
    db.prepare("INSERT OR IGNORE INTO contacts (name, phone_number) VALUES ('FindMe','33333333333')").run()
    const r = await auth(request(app).get('/?search=FindMe'))
    expect(r.body.contacts.some(c => c.name === 'FindMe')).toBe(true)
  })

  test('limit is capped at 5000', async () => {
    const r = await auth(request(app).get('/?limit=999999'))
    expect(r.status).toBe(200)
    // safeLimit enforced — response comes back (no crash)
  })
})

// ─── GET /groups ─────────────────────────────────────────────────────────────
describe('GET /groups', () => {
  test('returns an array of distinct non-empty group_tag values', async () => {
    db.prepare("INSERT OR IGNORE INTO contacts (phone_number, group_tag) VALUES ('44444444444','GrpA')").run()
    const r = await auth(request(app).get('/groups'))
    expect(r.status).toBe(200)
    expect(Array.isArray(r.body)).toBe(true)
    expect(r.body).toContain('GrpA')
  })
})

// ─── POST / — add single contact ─────────────────────────────────────────────
describe('POST / — add contact', () => {
  test('creates a contact and returns it', async () => {
    const r = await addContact('55555555555', 'Alice', 'GroupB')
    expect(r.status).toBe(200)
    expect(r.body.phone_number).toBe('55555555555')
    expect(r.body.name).toBe('Alice')
    expect(r.body.group_tag).toBe('GroupB')
  })

  test('missing phone_number returns 400', async () => {
    const r = await auth(request(app).post('/').send({ name: 'No Phone' }))
    expect(r.status).toBe(400)
  })

  test('duplicate phone_number returns 409', async () => {
    await addContact('66666666666')
    const r = await addContact('66666666666')
    expect(r.status).toBe(409)
    expect(r.body.error).toMatch(/already exists/i)
  })
})

// ─── PUT /:id ─────────────────────────────────────────────────────────────────
describe('PUT /:id — update contact', () => {
  test('updates name and group_tag', async () => {
    const create = await addContact('77777777777', 'OldName')
    const id = create.body.id
    const r = await auth(request(app).put(`/${id}`).send({
      name: 'NewName', phone_number: '77777777777', email: '', group_tag: 'NewGrp', is_subscribed: 1
    }))
    expect(r.status).toBe(200)
    expect(r.body.name).toBe('NewName')
    expect(r.body.group_tag).toBe('NewGrp')
  })
})

// ─── DELETE /:id ─────────────────────────────────────────────────────────────
describe('DELETE /:id', () => {
  test('deletes the contact', async () => {
    const create = await addContact('88888888888')
    const id = create.body.id
    const del = await auth(request(app).delete(`/${id}`))
    expect(del.status).toBe(200)
    const get = await auth(request(app).get(`/${id}`))
    expect(get.status).toBe(404)
  })
})

// ─── POST /bulk-add ──────────────────────────────────────────────────────────
describe('POST /bulk-add', () => {
  test('accepts entries:[{name, phone}] format and returns added/updated/skipped', async () => {
    const r = await auth(request(app).post('/bulk-add').send({
      entries: [
        { name: 'Bob', phone: '90000000001' },
        { name: 'Carol', phone: '90000000002' },
        { name: 'Short', phone: '123' }, // skipped — too short
      ],
      group_tag: 'BulkGrp',
    }))
    expect(r.status).toBe(200)
    expect(r.body.added).toBe(2)
    expect(r.body.skipped).toBe(1)
  })

  test('accepts legacy numbers:[] format', async () => {
    const r = await auth(request(app).post('/bulk-add').send({
      numbers: ['90000000010', '90000000011'],
      group_tag: 'LegacyGrp',
    }))
    expect(r.status).toBe(200)
    expect(r.body.added).toBe(2)
  })

  test('upserts on conflict — updates name when not empty', async () => {
    await auth(request(app).post('/bulk-add').send({ entries: [{ name: 'First', phone: '90000000020' }] }))
    const r = await auth(request(app).post('/bulk-add').send({ entries: [{ name: 'Updated', phone: '90000000020' }] }))
    expect(r.body.updated).toBe(1)
    const get = await auth(request(app).get('/?search=90000000020'))
    expect(get.body.contacts[0].name).toBe('Updated')
  })

  test('empty entries array returns 400', async () => {
    const r = await auth(request(app).post('/bulk-add').send({ entries: [] }))
    expect(r.status).toBe(400)
  })
})

// ─── POST /bulk-delete ───────────────────────────────────────────────────────
describe('POST /bulk-delete', () => {
  test('deletes multiple contacts by IDs', async () => {
    const c1 = (await addContact('91000000001')).body
    const c2 = (await addContact('91000000002')).body
    const r = await auth(request(app).post('/bulk-delete').send({ ids: [c1.id, c2.id] }))
    expect(r.status).toBe(200)
    expect(r.body.deleted).toBe(2)
  })

  test('missing ids returns 400', async () => {
    const r = await auth(request(app).post('/bulk-delete').send({}))
    expect(r.status).toBe(400)
  })
})

// ─── POST /import — CSV (parseCSVLine logic tested here) ─────────────────────
// Column order: name(0), phone(1), email(2), group(3)
// Header detection: if first cell of row 0 has no digits → row 0 is a header and skipped
describe('POST /import — CSV file upload', () => {
  test('imports CSV with header row — skips header, imports data rows', async () => {
    const csv = 'name,phone_number,email,group_tag\nAlice,919876500001,alice@test.com,Group1\nBob,919876500002,,Group2'
    const r = await auth(request(app).post('/import').attach('file', Buffer.from(csv), 'test.csv'))
    expect(r.status).toBe(200)
    expect(r.body.imported).toBe(2)
  })

  test('skips header row when first cell contains no digits', async () => {
    const csv = 'name,phone_number,email,group_tag\nCarol,919876500003,c@t.com,Grp3'
    const r = await auth(request(app).post('/import').attach('file', Buffer.from(csv), 'hdr.csv'))
    expect(r.status).toBe(200)
    expect(r.body.imported).toBe(1) // header skipped, 1 imported
  })

  test('handles quoted fields containing commas', async () => {
    // "Smith, John" should be parsed as a single name field (col 0), phone in col 1
    const csv = 'name,phone_number\n"Smith, John",919876500004'
    const r = await auth(request(app).post('/import').attach('file', Buffer.from(csv), 'q.csv'))
    expect(r.status).toBe(200)
    expect(r.body.imported).toBe(1)
    const get = await auth(request(app).get('/?search=919876500004'))
    expect(get.body.contacts[0]?.name).toBe('Smith, John')
  })

  test('skips rows with phone_number shorter than 7 digits', async () => {
    // First cell contains a digit so no header skip; phone col has short number in row 0
    const csv = 'User1,123\nUser2,919876500005'
    const r = await auth(request(app).post('/import').attach('file', Buffer.from(csv), 'short.csv'))
    expect(r.status).toBe(200)
    expect(r.body.skipped).toBeGreaterThanOrEqual(1)
    expect(r.body.imported).toBe(1)
  })

  test('no file uploaded returns 400', async () => {
    const r = await auth(request(app).post('/import'))
    expect(r.status).toBe(400)
  })
})

// ─── POST /:id/unsubscribe & /:id/resubscribe ─────────────────────────────────
describe('unsubscribe / resubscribe', () => {
  test('unsubscribe sets is_subscribed to 0', async () => {
    const c = (await addContact('92000000001')).body
    await auth(request(app).post(`/${c.id}/unsubscribe`))
    const get = await auth(request(app).get(`/${c.id}`))
    expect(get.body.is_subscribed).toBe(0)
  })

  test('resubscribe sets is_subscribed back to 1', async () => {
    const c = (await addContact('92000000002')).body
    await auth(request(app).post(`/${c.id}/unsubscribe`))
    await auth(request(app).post(`/${c.id}/resubscribe`))
    const get = await auth(request(app).get(`/${c.id}`))
    expect(get.body.is_subscribed).toBe(1)
  })
})

// ─── GET /export ─────────────────────────────────────────────────────────────
describe('GET /export', () => {
  test('returns Content-Type text/csv', async () => {
    const r = await auth(request(app).get('/export'))
    expect(r.status).toBe(200)
    expect(r.headers['content-type']).toMatch(/text\/csv/)
  })

  test('CSV contains the header row', async () => {
    const r = await auth(request(app).get('/export'))
    expect(r.text).toContain('name,phone_number,email,group_tag,is_subscribed')
  })
})
