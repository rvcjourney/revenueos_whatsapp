/**
 * Web version: every user is independent. These tests try to reach one user's data from another.
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_ws_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR
process.env.SKIP_ACTIVATION = '1'

jest.mock('nodemailer', () => ({ createTransport: jest.fn(() => ({ sendMail: jest.fn() })) }))

const request  = require('supertest')
const { app }  = require('../../src/backend/server')
const { getDb, getMainDb } = require('../../src/backend/database')
const { runInWorkspace, scopedKey, bindWorkspace } = require('../../src/backend/workspace')
const wa       = require('../../src/backend/whatsapp')
const sse      = require('../../src/backend/whatsapp-sse')

let A, B
const as = (u) => {
  const go = (m) => (url) => request(app)[m](url).set('Authorization', `Bearer ${u.token}`)
  return { get: go('get'), post: go('post'), put: go('put'), del: go('delete') }
}
async function newUser(email) {
  const r = await request(app).post('/api/auth/signup').send({ email, password: 'password1' })
  expect(r.status).toBe(201)
  return { token: r.body.token, id: r.body.user.id }
}

// Put a fake connected WhatsApp socket on a user's device
function fakeDevice(user) {
  const sendMessage = jest.fn().mockResolvedValue({ key: { id: 'x' } })
  return runInWorkspace(user.id, () => {
    const id = Number(getDb().prepare("INSERT INTO devices (name) VALUES ('d')").run().lastInsertRowid)
    wa.sessions.set(String(scopedKey(id)), { socket: { sendMessage }, status: 'connected' })
    return { id, sendMessage }
  })
}

beforeAll(async () => {
  A = await newUser('a@test.com')
  B = await newUser('b@test.com')
})
afterAll(() => {
  delete process.env.SKIP_ACTIVATION
  try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {}
})

describe('data isolation', () => {
  test('no workspace means no data access', () => {
    expect(() => getDb()).toThrow('Invalid workspace')
    expect(() => runInWorkspace('../1', () => getDb())).toThrow('Invalid workspace')
  })

  test('both users can store the same phone number and never see each other', async () => {
    await as(A).post('/api/contacts').send({ name: 'from A', phone_number: '911111111111' }).expect(200)
    await as(B).post('/api/contacts').send({ name: 'from B', phone_number: '911111111111' }).expect(200)
    for (const [u, name] of [[A, 'from A'], [B, 'from B']]) {
      const r = await as(u).get('/api/contacts')
      expect(r.body.contacts.map((c) => c.name)).toEqual([name])
    }
  })

  test.each([
    ['templates', '/api/templates', { name: 't', message_text: 'm' }],
    ['clients', '/api/clients', { name: 'c' }],
    ['autoreply', '/api/autoreply', { keyword: 'k', reply_message: 'r' }],
    ['welcome', '/api/autoreply/welcome', { message_text: 'w' }],
  ])('%s are private', async (_n, url, body) => {
    await as(A).post(url).send(body).expect(200)
    expect((await as(A).get(url)).body).toHaveLength(1)
    expect((await as(B).get(url)).body).toHaveLength(0)
  })

  test('settings and Meta credentials are private', async () => {
    await as(A).put('/api/settings').send({ app_name: 'A app' }).expect(200)
    expect((await as(B).get('/api/settings')).body.app_name).not.toBe('A app')
    await as(A).post('/api/meta/credentials').send({ access_token: 't', phone_number_id: 'PN', waba_id: 'W', webhook_token: 'tokA' }).expect(200)
    expect((await as(B).get('/api/meta/credentials')).body).toEqual({})
  })

  test('server-wide Meta credentials are not available to users', () => {
    process.env.WHATSAPP_ACCESS_TOKEN = 'server-secret'
    process.env.WHATSAPP_PHONE_NUMBER_ID = '999'
    const call = runInWorkspace(B.id, () => require('../../src/backend/whatsapp-api').sendTextMessage('1', 'x'))
    delete process.env.WHATSAPP_ACCESS_TOKEN
    delete process.env.WHATSAPP_PHONE_NUMBER_ID
    return expect(call).rejects.toThrow('not configured')
  })

  test('backup holds only own data and no accounts', async () => {
    const r = await as(A).get('/api/backup').buffer(true).parse((res, cb) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)))
    })
    const file = path.join(TEST_DIR, 'backup.db')
    fs.writeFileSync(file, r.body)
    const { DatabaseSync } = require('node:sqlite')
    const d = new DatabaseSync(file)
    expect(d.prepare('SELECT name FROM contacts').all().map((x) => x.name)).toEqual(['from A'])
    expect(d.prepare('SELECT COUNT(*) n FROM users').get().n).toBe(0)
    expect(d.prepare('SELECT COUNT(*) n FROM auth_sessions').get().n).toBe(0)
    d.close()
  })

  test('users cannot list or manage other users', async () => {
    for (const url of ['/api/users', '/api/USERS', '/api/users/']) expect((await as(A).get(url)).status).toBe(404)
    expect((await as(A).put(`/api/users/${B.id}`).send({ is_active: 0 })).status).toBe(404)
    expect((await as(A).del(`/api/users/${B.id}`)).status).toBe(404)
    expect((await as(A).get('/api/auth/me')).body.role).toBe('user')
  })
})

describe('files', () => {
  const upload = (u, name) => as(u).post('/api/media/upload').attach('file', Buffer.from('img-' + name), { filename: name, contentType: 'image/png' })

  test('uploads are private and need a token', async () => {
    const up = await upload(A, 'secret.png')
    expect(up.status).toBe(200)
    expect((await request(app).get('/uploads/secret.png')).status).toBe(401)
    expect((await request(app).get(`/uploads/secret.png?token=${A.token}`)).status).toBe(200)
    expect((await request(app).get(`/uploads/secret.png?token=${B.token}`)).status).toBe(404)
    for (const p of [`..%2f..%2f${A.id}%2fuploads%2fsecret.png`, `..%2fdatabase.db`]) {
      expect((await request(app).get(`/uploads/${p}?token=${B.token}`)).status).not.toBe(200)
    }
    expect((await as(B).get('/api/media')).body).toEqual([])
    expect((await as(B).del('/api/media/secret.png')).status).toBe(404)
  })

  test('CSV import (file upload) stays in the right workspace', async () => {
    const r = await as(B).post('/api/contacts/import').attach('file', Buffer.from('name,phone_number\nCsv,922222222222\n'), 'c.csv')
    expect(r.body.imported).toBe(1)
    expect((await as(A).get('/api/contacts?search=Csv')).body.total).toBe(0)
    expect((await as(B).get('/api/contacts?search=Csv')).body.total).toBe(1)
  })

  test('media_path cannot read outside own uploads', async () => {
    const dev = fakeDevice(B)
    const bad = [`../../${A.id}/uploads/secret.png`, '/uploads/../database.db', '../database.db',
      path.join(TEST_DIR, 'database.db'), '/etc/passwd', 'C:\\Windows\\win.ini']
    for (const p of bad) {
      await expect(runInWorkspace(B.id, () => wa.sendMediaMessage(dev.id, 'x@s', p, '', 'document'))).rejects.toThrow()
    }
    expect(dev.sendMessage).not.toHaveBeenCalled()
    await upload(B, 'mine.png')
    await runInWorkspace(B.id, () => wa.sendMediaMessage(dev.id, 'x@s', '/uploads/mine.png', '', 'image'))
    expect(dev.sendMessage).toHaveBeenCalledTimes(1)
  })

  test('single send with an attached file works', async () => {
    const dev = fakeDevice(A)
    const r = await as(A).post('/api/messages/send').field('device_id', String(dev.id)).field('phone_number', '911111111111')
      .field('message_text', 'hi').attach('media', Buffer.from('x'), { filename: 'p.png', contentType: 'image/png' })
    expect(r.body).toEqual({ success: true })
  })
})

describe('whatsapp and live events', () => {
  test('a user cannot send through another user device', async () => {
    const dev = fakeDevice(A)
    runInWorkspace(B.id, () => expect(wa.getDeviceStatus(dev.id + 1000)).toBe('disconnected'))
    const r = await as(B).post('/api/messages/send').send({ device_id: dev.id, phone_number: '911111111111', message_text: 'x' })
    expect(r.status).toBe(400)
    expect(dev.sendMessage).not.toHaveBeenCalled()
  })

  test('events only reach their owner', () => {
    const a = { write: jest.fn() }, b = { write: jest.fn() }
    const offA = runInWorkspace(A.id, () => sse.addSSEClient(a))
    const offB = runInWorkspace(B.id, () => sse.addSSEClient(b))
    runInWorkspace(A.id, () => sse.broadcastEvent('qr', { qr: 'secret' }))
    expect(a.write).toHaveBeenCalledTimes(1)
    expect(b.write).not.toHaveBeenCalled()
    // Callbacks fired later, from another user's context, still belong to A
    const handler = runInWorkspace(A.id, () => bindWorkspace(() => sse.broadcastEvent('x', {})))
    runInWorkspace(B.id, handler)
    expect(a.write).toHaveBeenCalledTimes(2)
    expect(b.write).not.toHaveBeenCalled()
    offA(); offB()
  })

  test('webhook delivers only to a verified owner of the phone number', async () => {
    await as(B).post('/api/meta/credentials').send({ access_token: 'x', phone_number_id: 'PN', waba_id: 'W', webhook_token: 'tokB' })
    runInWorkspace(A.id, () => getDb().prepare("UPDATE api_credentials SET phone_number='+91 1'").run()) // A verified, B not
    const body = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: 'PN' }, statuses: [{ id: 'w1', status: 'delivered', timestamp: '1700000000' }] } }] }] }
    await request(app).post('/webhook').send(body).expect(200)
    await new Promise((r) => setTimeout(r, 100))
    const n = (u) => runInWorkspace(u.id, () => getDb().prepare('SELECT COUNT(*) n FROM message_analytics').get().n)
    expect(n(A)).toBe(1)
    expect(n(B)).toBe(0)
    const verify = (t) => request(app).get('/webhook').query({ 'hub.mode': 'subscribe', 'hub.verify_token': t, 'hub.challenge': '42' })
    expect((await verify('tokB')).text).toBe('42')
    expect((await verify('nope')).status).toBe(403)
  })
})

describe('accounts', () => {
  test('a deactivated user is logged out immediately', async () => {
    const c = await newUser('c@test.com')
    getMainDb().prepare('UPDATE users SET is_active=0 WHERE id=?').run(c.id)
    expect((await as(c).get('/api/contacts')).status).toBe(401)
    expect((await request(app).get(`/api/sse?token=${c.token}`)).status).toBe(401)
  })

  test('password change works per user', async () => {
    expect((await as(A).post('/api/auth/change-password').send({ current_password: 'bad', new_password: 'newpass12' })).status).toBe(401)
    expect((await as(A).post('/api/auth/change-password').send({ current_password: 'password1', new_password: 'newpass12' })).status).toBe(200)
    expect((await request(app).post('/api/auth').send({ email: 'a@test.com', password: 'newpass12' })).status).toBe(200)
    expect((await request(app).post('/api/auth').send({ email: 'b@test.com', password: 'newpass12' })).status).toBe(401)
  })
})
