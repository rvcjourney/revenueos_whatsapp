/**
 * RevenueOS API and campaign schedules.
 */
const os     = require('os')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

const TEST_DIR = path.join(os.tmpdir(), `watest_ros_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR
process.env.SKIP_ACTIVATION = '1'
process.env.REVENUEOS_KEY = 'k'.repeat(40)
process.env.SUPABASE_PROJECTS = 'one@test.com=proj-1,two@test.com=proj-2'

let mockStatus = 'connected'
const mockSent = []
jest.mock('../../src/backend/whatsapp', () => ({
  connectDevice: jest.fn().mockResolvedValue({}), addSSEClient: jest.fn(() => () => {}), broadcastEvent: jest.fn(),
  getDeviceStatus: () => mockStatus, keepConnecting: jest.fn(), getQRCode: () => null, disconnectDevice: jest.fn(), sendTextMessage: async (d, jid, t) => { mockSent.push([jid, t]) },
  sendMediaMessage: jest.fn(), sendButtonMessage: jest.fn(), sessions: new Map(),
}))
jest.mock('nodemailer', () => ({ createTransport: jest.fn(() => ({ sendMail: jest.fn() })) }))

const request = require('supertest')
const { app } = require('../../src/backend/server')
const { openWorkspaceDb } = require('../../src/backend/database')
const { parseSchedule, withSchedule, scheduleResumeAt, campaignLimitResumeAt } = require('../../src/backend/pacing')

const BASE = '/api/v1/integrations/revenueos'
const call = (m, url, body, key = process.env.REVENUEOS_KEY) => {
  const r = request(app)[m](BASE + url).set('X-RevenueOS-Key', key)
  return body ? r.send(body) : r
}
const payload = (over = {}) => ({
  reference: 'REF-1', client_reference: 'proj-1', auto_start: false,
  message: { template: 'Hi {name} from {company}, this is {sender}', variables: { sender: 'Ravi' }, media_url: null },
  recipients: [
    { phone: '+91 98765 43210', name: 'Ramesh', company: '{city}', city: 'Pune' },
    { phone: '919876543210', name: 'Again' }, { phone: '123' }, { phone: '915555555555' },
  ],
  ...over,
})
const C1 = { client_reference: 'proj-1' }
let db, token

afterAll(() => {
  for (const k of ['SKIP_ACTIVATION', 'REVENUEOS_KEY', 'SUPABASE_PROJECTS']) delete process.env[k]
  try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {}
})

beforeAll(async () => {
  const signup = (email) => request(app).post('/api/auth/signup').send({ email, password: 'password1' })
  const r = await signup('one@test.com')
  await signup('two@test.com')
  token = r.body.token
  db = openWorkspaceDb(r.body.user.id)
})

test('needs the key, and a login does not replace it', async () => {
  expect((await call('post', '/launch', payload(), 'wrong')).status).toBe(401)
  expect((await request(app).post(BASE + '/launch').set('Authorization', `Bearer ${token}`).send(payload())).status).toBe(401)
  const key = process.env.REVENUEOS_KEY
  process.env.REVENUEOS_KEY = ''
  expect((await call('post', '/launch', payload(), '')).status).toBe(503)
  process.env.REVENUEOS_KEY = key
})

test('rejects what it cannot do safely', async () => {
  expect((await call('post', '/launch', payload())).status).toBe(409) // no phone linked
  db.exec("INSERT INTO devices (id, name) VALUES (1, 'Main')")
  for (const [bad, status] of [
    [{ client_reference: 'nope' }, 404], [{ client_reference: { a: 1 } }, 400], [{ reference: '' }, 400], [{ auto_start: true }, 400],
    [{ message: { template: 'Hi {sender}' } }, 400], [{ message: { template: 'Hi', media_url: 'http://x' } }, 400],
    [{ recipients: [] }, 400], [{ recipients: [{ phone: '1' }] }, 400], [{ device: 'Other' }, 400], [{ schedule: { weekdays: [9] } }, 400],
  ]) expect([bad, (await call('post', '/launch', payload(bad))).status]).toEqual([bad, status])
  expect(db.prepare('SELECT COUNT(*) n FROM campaigns').get().n).toBe(0)
})

test('creates one draft, with finished texts', async () => {
  db.exec("INSERT INTO opt_outs (phone_number) VALUES ('915555555555')")
  const r = await call('post', '/launch', payload({ device: 'main' }))
  expect(r.status).toBe(201)
  expect(r.body).toMatchObject({ reference: 'REF-1', status: 'draft', approved: false, recipients_created: 1, device: { id: 1, name: 'Main' } })
  expect(r.body.skipped.map((s) => s.reason)).toEqual(['duplicate', 'invalid_phone', 'unsubscribed'])
  const again = await call('post', '/launch', payload())
  expect(again.status).toBe(200)
  expect(again.body).toMatchObject({ duplicate: true, campaign_id: r.body.campaign_id })
  const s = await call('get', '/campaigns/REF-1/samples?client_reference=proj-1')
  expect(s.body.samples).toEqual([{ phone: '919876543210', contact_name: 'Ramesh', text: 'Hi Ramesh from {city}, this is Ravi' }])
  expect(mockSent).toEqual([])
})

test("another project can't see or start it", async () => {
  expect((await call('get', '/campaigns/REF-1?client_reference=proj-2')).status).toBe(404)
  expect((await call('post', '/campaigns/REF-1/start', { client_reference: 'proj-2' })).status).toBe(404)
})

test('cannot be edited in the app', async () => {
  const id = db.prepare("SELECT id FROM campaigns WHERE external_ref='REF-1'").get().id
  const r = await request(app).put(`/api/campaigns/${id}`).set('Authorization', `Bearer ${token}`).send({ name: 'x', template_id: 1, device_id: 1 })
  expect(r.status).toBe(400)
})

test('approve, then start, then it is sent once', async () => {
  expect((await call('post', '/campaigns/REF-1/start', C1)).status).toBe(409)
  expect((await call('post', '/campaigns/REF-1/approve', C1)).body.approved).toBe(true)
  mockStatus = 'disconnected'
  expect((await call('post', '/campaigns/REF-1/start', C1)).status).toBe(409)
  mockStatus = 'connected'
  expect((await call('post', '/campaigns/REF-1/start', C1)).status).toBe(200)
  await new Promise((r) => setTimeout(r, 300))
  expect(mockSent).toEqual([['919876543210@s.whatsapp.net', 'Hi Ramesh from {city}, this is Ravi']])
  expect((await call('get', '/campaigns/REF-1?client_reference=proj-1')).body).toMatchObject({ status: 'completed', messages: { sent: 1 } })
  expect((await call('post', '/campaigns/REF-1/start', C1)).status).toBe(409)
})

test('cancel stops a draft for good', async () => {
  await call('post', '/launch', payload({ reference: 'REF-2' }))
  expect((await call('post', '/campaigns/REF-2/cancel', C1)).body.status).toBe('cancelled')
  expect((await call('post', '/campaigns/REF-2/approve', C1)).status).toBe(409)
})

test('a closed window pauses instead of sending', async () => {
  const today = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(new Date())
  const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(today) + 1
  await call('post', '/launch', payload({ reference: 'REF-3', schedule: { timezone: 'UTC', weekdays: [(day % 7) + 1] } }))
  await call('post', '/campaigns/REF-3/approve', C1)
  const before = mockSent.length
  await call('post', '/campaigns/REF-3/start', C1)
  await new Promise((r) => setTimeout(r, 300))
  expect(mockSent.length).toBe(before)
  expect((await call('get', '/campaigns/REF-3?client_reference=proj-1')).body).toMatchObject({ status: 'paused', pause_reason: 'hours' })
})

describe('schedule', () => {
  const s = parseSchedule({ timezone: 'Asia/Kolkata', weekdays: [1, 2, 3, 4, 5], window_start_local: '09:30:00', window_end_local: '17:30:00', daily_limit: 2, min_gap_seconds: 8, max_gap_seconds: 25 })

  test('next opening follows the time zone and weekdays', () => {
    expect(scheduleResumeAt(s, new Date('2026-12-01T06:00:00Z'))).toBe(null) // Tue 11:30 IST
    expect(scheduleResumeAt(s, new Date('2026-12-01T01:00:00Z')).toISOString()).toBe('2026-12-01T04:00:00.000Z')
    expect(scheduleResumeAt(s, new Date('2026-12-04T13:00:00Z')).toISOString()).toBe('2026-12-07T04:00:00.000Z') // Fri evening -> Mon
  })

  test('can only be stricter than the settings', () => {
    expect(withSchedule({ delayMin: 20, delayMax: 60 }, s)).toMatchObject({ delayMin: 20, delayMax: 60 })
    expect(withSchedule({ delayMin: 3, delayMax: 5 }, s)).toMatchObject({ delayMin: 8, delayMax: 25 })
  })

  test('daily limit of the campaign', () => {
    const id = Number(db.prepare("INSERT INTO campaigns (name) VALUES ('x')").run().lastInsertRowid)
    const add = () => db.prepare("INSERT INTO messages (campaign_id, phone_number, status, sent_at) VALUES (?, '1', 'sent', CURRENT_TIMESTAMP)").run(id)
    add()
    expect(campaignLimitResumeAt(db, id, s)).toBe(null)
    add()
    expect(campaignLimitResumeAt(db, id, s).getTime()).toBeGreaterThan(Date.now() + 24 * 3600000)
  })
})

test("a phone used by an unfinished campaign can't be deleted", async () => {
  const r = await request(app).delete('/api/devices/1').set('Authorization', `Bearer ${token}`)
  expect(r.status).toBe(409)
  expect(r.body.error).toMatch(/unfinished campaign/)
})

test('a campaign whose phone was removed moves to the connected phone', async () => {
  await call('post', '/launch', payload({ reference: 'REF-9' }))
  await call('post', '/campaigns/REF-9/approve', C1)
  const id = db.prepare("SELECT id FROM campaigns WHERE external_ref = 'REF-9'").get().id
  db.prepare('UPDATE campaigns SET device_id = NULL WHERE id = ?').run(id)
  db.prepare('UPDATE messages SET device_id = NULL WHERE campaign_id = ?').run(id)
  const before = mockSent.length
  expect((await call('post', '/campaigns/REF-9/start', C1)).status).toBe(200)
  await new Promise((r) => setTimeout(r, 300))
  expect(mockSent.length).toBe(before + 1)
  expect(db.prepare('SELECT device_id FROM campaigns WHERE id = ?').get(id).device_id).toBe(1)
})

test('without any phone it waits and says why', () => {
  const { runCampaign } = require('../../src/backend/scheduler')
  const { runInWorkspace } = require('../../src/backend/workspace')
  const id = Number(db.prepare("INSERT INTO campaigns (name, status, external_ref) VALUES ('n', 'draft', 'REF-10')").run().lastInsertRowid)
  mockStatus = 'disconnected'
  const userId = Number(require('../../src/backend/database').getMainDb().prepare("SELECT id FROM users WHERE email = 'one@test.com'").get().id)
  return runInWorkspace(userId, () => runCampaign(id)).then(() => {
    mockStatus = 'connected'
    expect(db.prepare('SELECT status, pause_reason FROM campaigns WHERE id = ?').get(id)).toEqual({ status: 'paused', pause_reason: 'no_device' })
  })
})

describe('account', () => {
  const ensure = (body) => call('post', '/account', body)

  test('creates a new account once', async () => {
    expect((await ensure({ client_reference: 'bad.ref', email: 'n@test.com', password: 'password1' })).status).toBe(400)
    expect((await ensure({ client_reference: 'new-1', email: 'n@test.com', password: 'short' })).status).toBe(400)
    expect((await ensure({ client_reference: 'new-1', email: 'not-an-email', password: 'password1' })).status).toBe(400)
    const r = await ensure({ client_reference: 'new-1', email: 'N@test.com', password: 'password1' })
    expect(r.body).toMatchObject({ exists: true, email: 'n@test.com' })
    expect((await ensure({ client_reference: 'new-1' })).body.email).toBe('n@test.com')
    expect((await request(app).post('/api/auth').send({ email: 'n@test.com', password: 'password1' })).status).toBe(200)
  })

  test("someone else's account is not taken without its password", async () => {
    expect((await ensure({ client_reference: 'take', email: 'two@test.com', password: 'wrong-one' })).status).toBe(403)
    expect((await ensure({ client_reference: 'take', email: 'two@test.com', password: 'password1' })).status).toBe(200)
    expect((await ensure({ client_reference: 'take-2', email: 'two@test.com', password: 'password1' })).status).toBe(409)
  })
})

describe('linking a phone', () => {
  test('trying again reuses the unlinked device', async () => {
    db.exec("UPDATE devices SET phone_number = '911111111111'")
    mockStatus = 'disconnected'
    const a = await call('post', '/devices', C1)
    const b = await call('post', '/devices', C1)
    mockStatus = 'connected'
    expect(a.status).toBe(201)
    expect(b.body).toMatchObject({ device_id: a.body.device_id, reused: true })
  })

  test('a connected phone is not logged out by reconnect', async () => {
    expect((await call('post', '/devices/1/reconnect', C1)).status).toBe(409)
  })

  test('a test message respects STOP and counts toward the limit', async () => {
    db.exec("INSERT OR IGNORE INTO opt_outs (phone_number) VALUES ('917777777777')")
    expect((await call('post', '/devices/1/test', { ...C1, phone: '917777777777' })).status).toBe(409)
    const n = () => db.prepare("SELECT COUNT(*) n FROM messages WHERE device_id = 1 AND campaign_id IS NULL AND status = 'sent'").get().n
    const before = n()
    expect((await call('post', '/devices/1/test', { ...C1, phone: '918888888888' })).status).toBe(200)
    expect(n()).toBe(before + 1)
  })
})
