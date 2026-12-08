const { DatabaseSync } = require('node:sqlite')
const { applyReceipt, baileysStatus, onMessagesUpdate, onReceiptUpdate, phoneForLid } = require('../../src/backend/receipts')

function freshDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, wa_message_id TEXT, delivery_status TEXT DEFAULT 'sent',
    delivered_at DATETIME, read_at DATETIME, recipient_lid TEXT, phone_number TEXT)`)
  db.prepare("INSERT INTO messages (wa_message_id, phone_number) VALUES ('ABC', '919876543210')").run()
  return db
}
const row = (db) => db.prepare("SELECT * FROM messages WHERE wa_message_id = 'ABC'").get()

describe('receipts', () => {
  test('maps Baileys status codes (5 = played counts as read)', () => {
    expect([2, 3, 4, 5].map(baileysStatus)).toEqual([null, 'delivered', 'read', 'read'])
  })

  test('moves forward only and keeps the first times', () => {
    const db = freshDb()
    applyReceipt(db, 'ABC', 'delivered', '2026-12-08T10:00:00.000Z')
    applyReceipt(db, 'ABC', 'read', '2026-12-08T10:05:00.000Z')
    applyReceipt(db, 'ABC', 'delivered', '2026-12-08T11:00:00.000Z') // late duplicate
    applyReceipt(db, 'ABC', 'failed')
    expect(row(db)).toMatchObject({ delivery_status: 'read', delivered_at: '2026-12-08T10:00:00.000Z', read_at: '2026-12-08T10:05:00.000Z' })
  })

  test('read first also fills delivered; unknown ids and statuses change nothing', () => {
    const db = freshDb()
    expect(applyReceipt(db, 'NOPE', 'read')).toBe(false)
    expect(applyReceipt(db, 'ABC', 'deleted')).toBe(false)
    applyReceipt(db, 'ABC', 'read', '2026-12-08T10:05:00.000Z')
    expect(row(db)).toMatchObject({ delivery_status: 'read', delivered_at: '2026-12-08T10:05:00.000Z' })
  })

  test('Baileys events: matched by id even for an @lid chat; incoming messages ignored', () => {
    const db = freshDb()
    onMessagesUpdate(db, [{ key: { id: 'ABC', fromMe: false, remoteJid: '1@lid' }, update: { status: 4 } }])
    expect(row(db).delivery_status).toBe('sent')
    onMessagesUpdate(db, [{ key: { id: 'ABC', fromMe: true, remoteJid: '123456789012345@lid' }, update: { status: 3 } }])
    expect(row(db).delivery_status).toBe('delivered')
    onReceiptUpdate(db, [{ key: { id: 'ABC', fromMe: true }, receipt: { readTimestamp: 1796725200 } }])
    expect(row(db)).toMatchObject({ delivery_status: 'read', read_at: new Date(1796725200000).toISOString() })
  })

  test('a receipt under an @lid remembers it, so a reply from that @lid finds our number', () => {
    const db = freshDb()
    expect(phoneForLid(db, '123456789012345')).toBeNull()
    onMessagesUpdate(db, [{ key: { id: 'ABC', fromMe: true, remoteJid: '123456789012345:7@lid' }, update: { status: 3 } }])
    expect(phoneForLid(db, '123456789012345')).toBe('919876543210')
  })
})
