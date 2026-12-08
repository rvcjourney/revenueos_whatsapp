/**
 * Delivery receipts for messages we sent: one place for the Meta webhook and the Baileys socket.
 * Matched by WhatsApp message id only, so a chat WhatsApp addresses by a private id (@lid) works too.
 */
const RANK = { sent: 1, delivered: 2, read: 3 }

// Baileys proto WebMessageInfo.Status: 2 SERVER_ACK, 3 DELIVERY_ACK, 4 READ, 5 PLAYED (counted as read)
function baileysStatus(code) {
  return code === 3 ? 'delivered' : code === 4 || code === 5 ? 'read' : null
}

/**
 * Sets delivery_status / delivered_at / read_at on our message with this wa_message_id.
 * Status only moves forward (a late 'delivered' never undoes 'read'; 'failed' only replaces 'sent');
 * each time is kept from its first sighting. Returns true when a message was changed.
 */
function applyReceipt(db, waMessageId, status, at = new Date().toISOString()) {
  if (!waMessageId || !(status in RANK || status === 'failed')) return false
  const deliveredAt = status === 'delivered' || status === 'read' ? at : null
  const readAt = status === 'read' ? at : null
  const rank = RANK[status] || 0
  return db.prepare(`
    UPDATE messages SET
      delivery_status = CASE
        WHEN ? = 'failed' THEN CASE WHEN COALESCE(delivery_status, 'sent') = 'sent' THEN 'failed' ELSE delivery_status END
        WHEN ? > (CASE delivery_status WHEN 'read' THEN 3 WHEN 'delivered' THEN 2 ELSE 1 END) OR delivery_status = 'failed' THEN ?
        ELSE delivery_status END,
      delivered_at = COALESCE(delivered_at, ?),
      read_at = COALESCE(read_at, ?)
    WHERE wa_message_id = ?
  `).run(status, rank, status, deliveredAt, readAt, waMessageId).changes > 0
}

// WhatsApp may report a receipt under the recipient's private id (…@lid). Remembering it on our
// message lets a later reply from that @lid be traced back to the number we sent to (phoneForLid).
function rememberLid(db, key) {
  const jid = String(key?.remoteJid || '')
  if (!jid.endsWith('@lid')) return
  const lid = jid.split('@')[0].split(':')[0]
  if (lid) db.prepare('UPDATE messages SET recipient_lid = ? WHERE wa_message_id = ? AND recipient_lid IS NULL').run(lid, key.id)
}

// The number we messaged that WhatsApp now shows as this @lid, if a receipt told us.
function phoneForLid(db, lid) {
  if (!lid) return null
  return db.prepare('SELECT phone_number FROM messages WHERE recipient_lid = ? ORDER BY id DESC LIMIT 1').get(String(lid))?.phone_number || null
}

// Baileys 'messages.update': [{ key, update: { status } }]
function onMessagesUpdate(db, updates) {
  for (const { key, update } of updates || []) {
    const status = key?.fromMe ? baileysStatus(update?.status) : null
    if (!status) continue
    applyReceipt(db, key.id, status)
    rememberLid(db, key)
  }
}

// Baileys 'message-receipt.update': [{ key, receipt: { receiptTimestamp, readTimestamp, playedTimestamp } }]
function onReceiptUpdate(db, receipts) {
  const iso = (t) => (t ? new Date(Number(t) * 1000).toISOString() : null)
  for (const { key, receipt } of receipts || []) {
    if (!key?.fromMe || !receipt) continue
    rememberLid(db, key)
    const read = iso(receipt.readTimestamp) || iso(receipt.playedTimestamp)
    const delivered = iso(receipt.receiptTimestamp)
    if (delivered) applyReceipt(db, key.id, 'delivered', delivered)
    if (read) applyReceipt(db, key.id, 'read', read)
  }
}

module.exports = { applyReceipt, baileysStatus, onMessagesUpdate, onReceiptUpdate, phoneForLid }
