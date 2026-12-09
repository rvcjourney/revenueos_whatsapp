/**
 * Data integrity: phone numbers, opt-outs, {city}/{custom}, template deletion, references, migration.
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_int_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

const mockSocket = {
  user: { id: '1@s.whatsapp.net' },
  sendMessage: jest.fn().mockResolvedValue({ key: { id: 'x' } }),
  sendPresenceUpdate: jest.fn().mockResolvedValue(),
}

const express = require('express')
const request = require('supertest')
const { DatabaseSync } = require('node:sqlite')
const { getDb } = require('../../src/backend/database')
const { normalizePhone, senderPhone, optOut, isUnsubscribed, lastCampaignFor } = require('../../src/backend/phone')
const { migrate } = require('../../src/backend/migrations')
const wa = require('../../src/backend/whatsapp')

const db = getDb()
const app = express().use(express.json()).use((req, _r, next) => { req.user = { userId: 1, role: 'admin' }; next() })
app.use('/contacts', require('../../src/backend/routes/contacts'))
app.use('/templates', require('../../src/backend/routes/templates'))
app.use('/clients', require('../../src/backend/routes/clients'))
app.use('/campaigns', require('../../src/backend/routes/campaigns'))
app.use('/messages', require('../../src/backend/routes/messages'))

const contact = (phone) => db.prepare('SELECT * FROM contacts WHERE phone_number = ?').get(phone)
const add = (body) => request(app).post('/contacts').send(body)
const importCsv = (text) => request(app).post('/contacts/import').attach('file', Buffer.from(text), 'c.csv')
const newId = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid)

afterAll(() => { try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {} })
beforeEach(() => db.exec('DELETE FROM messages; DELETE FROM received_messages; DELETE FROM campaigns; DELETE FROM contacts; DELETE FROM opt_outs; DELETE FROM templates; DELETE FROM clients;'))

describe('phone numbers', () => {
  test.each(['+91 98765-43210', '0091 9876543210', '919876543210', '(91) 98765 43210'])('%s is one number', (p) =>
    expect(normalizePhone(p)).toBe('919876543210'))

  test('the same person cannot be added twice', async () => {
    expect((await add({ phone_number: '+91 98765 43210' })).body.phone_number).toBe('919876543210')
    expect((await add({ phone_number: '919876543210' })).status).toBe(409)
    expect((await add({ phone_number: 'abc' })).status).toBe(400)
  })

  test('editing to an existing number is refused', async () => {
    await add({ phone_number: '911111111111' })
    const b = (await add({ phone_number: '912222222222' })).body
    expect((await request(app).put(`/contacts/${b.id}`).send({ ...b, phone_number: '+91 1111111111' })).status).toBe(409)
  })

  test('a campaign messages a repeated number once', async () => {
    const t = newId("INSERT INTO templates (name, message_text) VALUES ('t','x')")
    const d = newId("INSERT INTO devices (name) VALUES ('d')")
    const r = await request(app).post('/campaigns').send({ name: 'c', template_id: t, device_id: d, phone_numbers: ['+91 9876543210', '919876543210'] })
    expect(r.body.total_contacts).toBe(1)
  })

  test('reply matching ignores formatting but not different people', () => {
    const c = newId("INSERT INTO campaigns (name) VALUES ('c')")
    db.prepare("INSERT INTO messages (campaign_id, phone_number, status) VALUES (?, '919876543210', 'sent')").run(c)
    expect(lastCampaignFor(db, '+919876543210')).toBe(c)
    expect(lastCampaignFor(db, '9876543210')).toBe(c)
    expect(lastCampaignFor(db, '543210')).toBe(null)
    expect(lastCampaignFor(db, '449876543210')).toBe(null)
  })
})

describe('STOP', () => {
  test('stops every way the number was saved', async () => {
    await add({ phone_number: '9876543210' })
    await add({ phone_number: '+91 9876543210' })
    optOut(db, '919876543210')
    expect(contact('9876543210').is_subscribed).toBe(0)
    expect(contact('919876543210').is_subscribed).toBe(0)
    expect(isUnsubscribed(db, '+91 98765 43210')).toBe(true)
    expect(isUnsubscribed(db, '918888888888')).toBe(false)
  })

  test('is kept for someone who is not a contact, and shows on the unsubscribed list', async () => {
    optOut(db, '917777777777')
    expect((await request(app).get('/contacts?subscribed=0')).body.total).toBe(1)
    expect(isUnsubscribed(db, '917777777777')).toBe(true)
  })

  test('survives delete, re-add, CSV, paste and renumbering', async () => {
    const c = (await add({ phone_number: '919876543210' })).body
    optOut(db, '919876543210')
    await request(app).delete(`/contacts/${c.id}`)
    expect(isUnsubscribed(db, '919876543210')).toBe(true)
    expect((await add({ phone_number: '9876543210' })).body.is_subscribed).toBe(0)
    await importCsv('name,phone_number\nA,+91 9876543210\n')
    expect(contact('919876543210').is_subscribed).toBe(0)
    await request(app).post('/contacts/bulk-add').send({ entries: [{ name: 'B', phone: '919876543210' }] })
    expect(contact('919876543210').is_subscribed).toBe(0)
    const other = (await add({ phone_number: '916666666666' })).body
    db.prepare("DELETE FROM contacts WHERE phone_number = '919876543210'").run()
    expect((await request(app).put(`/contacts/${other.id}`).send({ phone_number: '919876543210' })).body.is_subscribed).toBe(0)
  })

  test('an edit form opened earlier cannot subscribe them again', async () => {
    const c = (await add({ phone_number: '919876543210' })).body
    optOut(db, c.phone_number)
    const r = await request(app).put(`/contacts/${c.id}`).send({ ...c, name: 'New name' })
    expect(r.body).toMatchObject({ name: 'New name', is_subscribed: 0 })
  })

  test('resubscribing by hand works', async () => {
    const c = (await add({ phone_number: '919876543210' })).body
    await request(app).post(`/contacts/${c.id}/unsubscribe`)
    expect(isUnsubscribed(db, c.phone_number)).toBe(true)
    await request(app).post(`/contacts/${c.id}/resubscribe`)
    expect(isUnsubscribed(db, c.phone_number)).toBe(false)
  })

  test('CSV export keeps opt-outs when imported elsewhere', async () => {
    await importCsv('name,phone_number,email,group_tag,is_subscribed,city\nA,911111111111,,,0,Pune\nB,912222222222,,,1,Delhi\n')
    expect(contact('911111111111')).toMatchObject({ is_subscribed: 0, city: 'Pune' })
    expect(contact('912222222222')).toMatchObject({ is_subscribed: 1, city: 'Delhi' })
  })

  test('a single message to them is refused', async () => {
    const d = newId("INSERT INTO devices (name) VALUES ('d')")
    wa.sessions.set(String(d), { socket: mockSocket, status: 'connected' })
    optOut(db, '919876543210')
    const r = await request(app).post('/messages/send').send({ device_id: d, phone_number: '9876543210', message_text: 'x' })
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/unsubscribed/)
    expect(mockSocket.sendMessage).not.toHaveBeenCalled()
  })

  test('the number is found behind a private id', () => {
    expect(senderPhone({ remoteJid: '919876543210@s.whatsapp.net' })).toEqual({ phone: '919876543210', isPhone: true })
    expect(senderPhone({ remoteJid: '55555@lid', senderPn: '919876543210:3@s.whatsapp.net' })).toEqual({ phone: '919876543210', isPhone: true })
    expect(senderPhone({ remoteJid: '55555@lid', remoteJidAlt: '919876543210@s.whatsapp.net' })).toEqual({ phone: '919876543210', isPhone: true })
    expect(senderPhone({ remoteJid: '55555@lid' })).toEqual({ phone: '55555', isPhone: false })
  })
})

describe('contact fields', () => {
  test('city and custom are saved, edited and imported', async () => {
    const c = (await add({ phone_number: '911111111111', city: 'Pune', custom: 'VIP' })).body
    expect(c).toMatchObject({ city: 'Pune', custom: 'VIP' })
    expect((await request(app).put(`/contacts/${c.id}`).send({ ...c, city: 'Delhi' })).body).toMatchObject({ city: 'Delhi', custom: 'VIP' })
    await request(app).post('/contacts/bulk-add').send({ entries: [{ name: 'X', phone: '912222222222', city: 'Goa', custom: 'n', email: 'x@y.z', group_tag: 'g' }] })
    expect(contact('912222222222')).toMatchObject({ city: 'Goa', custom: 'n', email: 'x@y.z', group_tag: 'g' })
  })

  test('CSV columns can be in any order; a file without a header keeps its first row', async () => {
    await importCsv('﻿city,Phone,Name\nGoa,911111111111,Asha\n')
    expect(contact('911111111111')).toMatchObject({ name: 'Asha', city: 'Goa' })
    await importCsv('Ravi,912222222222,r@x.y,leads,Pune,VIP\n')
    expect(contact('912222222222')).toMatchObject({ name: 'Ravi', email: 'r@x.y', group_tag: 'leads', city: 'Pune', custom: 'VIP' })
  })

  test('export quotes safely and includes city', async () => {
    await add({ name: 'A "B", C', phone_number: '911111111111', city: '=1+1' })
    const csv = (await request(app).get('/contacts/export')).text
    expect(csv).toContain('"A ""B"", C"')
    expect(csv).toContain('"\'=1+1"')
  })
})

describe('campaign variables', () => {
  test('{city} and {custom} are filled in', async () => {
    db.exec("UPDATE settings SET value='0' WHERE key='daily_limit'")
    const d = newId("INSERT INTO devices (name) VALUES ('d')")
    const t = newId("INSERT INTO templates (name, message_text) VALUES ('t', 'Hi {name} from {city} {custom}')")
    await add({ name: 'Asha', phone_number: '+91 1111111111', city: 'Pune', custom: 'VIP' })
    const sendMessage = jest.fn().mockResolvedValue({ key: { id: 'x' } })
    wa.sessions.set(String(d), { socket: { sendMessage }, status: 'connected' })
    const c = (await request(app).post('/campaigns').send({ name: 'c', template_id: t, device_id: d, phone_numbers: ['+91 11111 11111'] })).body
    await require('../../src/backend/scheduler').runCampaign(c.id)
    expect(sendMessage).toHaveBeenCalledWith('911111111111@s.whatsapp.net', { text: 'Hi Asha from Pune VIP' })
  })
})

describe('deleting', () => {
  test('a template in use is refused with a reason; afterwards it deletes and history stays', async () => {
    const t = newId("INSERT INTO templates (name, message_text) VALUES ('t','x')")
    const c = newId("INSERT INTO campaigns (name, template_id, status) VALUES ('Diwali', ?, 'paused')", t)
    db.prepare("INSERT INTO messages (campaign_id, phone_number, message_text, status) VALUES (?, '911111111111', 'x', 'sent')").run(c)
    const r = await request(app).delete(`/templates/${t}`)
    expect(r.status).toBe(409)
    expect(r.body.error).toContain('Diwali')
    db.prepare("UPDATE campaigns SET status = 'completed' WHERE id = ?").run(c)
    expect((await request(app).delete(`/templates/${t}`)).status).toBe(200)
    expect(db.prepare('SELECT template_id FROM campaigns WHERE id = ?').get(c).template_id).toBe(null)
    expect(db.prepare('SELECT COUNT(*) n FROM messages').get().n).toBe(1)
  })

  test('deleting clients and campaigns leaves no dangling links', async () => {
    const cl = newId("INSERT INTO clients (name) VALUES ('cl')")
    await add({ phone_number: '911111111111', client_id: cl })
    const c = newId("INSERT INTO campaigns (name, client_id) VALUES ('c', ?)", cl)
    db.prepare("INSERT INTO received_messages (from_number, campaign_id) VALUES ('1', ?)").run(c)
    db.prepare('DELETE FROM clients WHERE id = ?').run(cl)
    expect(contact('911111111111').client_id).toBe(null)
    db.prepare('DELETE FROM campaigns WHERE id = ?').run(c)
    expect(db.prepare('SELECT campaign_id FROM received_messages').get().campaign_id).toBe(null)
  })

  test('links to records that do not exist are dropped, valid ones kept', async () => {
    expect((await add({ phone_number: '911111111111', client_id: 9999 })).body.client_id).toBe(null)
    const cl = newId("INSERT INTO clients (name) VALUES ('cl')")
    expect((await add({ phone_number: '912222222222', client_id: String(cl) })).body.client_id).toBe(cl)
    db.prepare("INSERT INTO received_messages (from_number, campaign_id) VALUES ('1', 777)").run()
    expect(db.prepare('SELECT campaign_id FROM received_messages').get().campaign_id).toBe(null)
  })
})

describe('upgrading an existing database', () => {
  test('merges duplicates (opt-out wins), cleans links, makes a backup, runs once', () => {
    const file = path.join(TEST_DIR, 'old', 'database.db')
    fs.mkdirSync(path.dirname(file))
    db.prepare('VACUUM INTO ?').run(file)
    const old = new DatabaseSync(file)
    for (const { name } of old.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all()) old.exec(`DROP TRIGGER ${name}`)
    old.exec(`PRAGMA user_version = 0;
      INSERT INTO contacts (name, phone_number, city, is_subscribed) VALUES ('Asha', '+91 98765 43210', '', 1), ('', '919876543210', 'Pune', 0), ('Ravi', '+912222222222', '', 1), ('Bad', 'n/a', '', 1);
      INSERT INTO messages (phone_number, status) VALUES ('+91 98765 43210', 'sent');
      UPDATE contacts SET client_id = 55 WHERE name = 'Ravi';`)
    migrate(old, file)
    const rows = old.prepare('SELECT name, phone_number, city, is_subscribed, client_id FROM contacts ORDER BY id').all().map((r) => ({ ...r }))
    expect(rows).toEqual([
      { name: 'Asha', phone_number: '919876543210', city: 'Pune', is_subscribed: 0, client_id: null },
      { name: 'Ravi', phone_number: '912222222222', city: null, is_subscribed: 1, client_id: null },
      { name: 'Bad', phone_number: 'n/a', city: '', is_subscribed: 1, client_id: null },
    ])
    expect(old.prepare('SELECT phone_number FROM messages').get().phone_number).toBe('919876543210')
    expect(old.prepare('SELECT phone_number FROM opt_outs').all().map((r) => r.phone_number)).toEqual(['919876543210'])
    expect(fs.existsSync(path.join(TEST_DIR, 'old', 'database.before-v1.db'))).toBe(true)
    old.exec("INSERT INTO contacts (phone_number) VALUES ('+1 5')")
    migrate(old, file)
    expect(old.prepare("SELECT COUNT(*) n FROM contacts WHERE phone_number = '+1 5'").get().n).toBe(1)
    old.close()
  })
})
