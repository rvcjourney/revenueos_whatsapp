/**
 * One way to write a phone number: digits only, no leading zeros.
 * "+91 98765-43210" and "0091 9876543210" both become "919876543210".
 */
function normalizePhone(value) {
  return String(value ?? '').replace(/\D/g, '').replace(/^0+/, '')
}

// SQL condition: same number, or one is the other without its country code (10+ digits).
// Errs towards matching, because it decides who must NOT be messaged.
function samePhoneSql(a, b) {
  return `(${a} = ${b}
    OR (length(${a}) >= 10 AND ${b} LIKE '%' || ${a})
    OR (length(${b}) >= 10 AND ${a} LIKE '%' || ${b}))`
}

// The sender's real number. WhatsApp may address a chat by a private id (…@lid);
// the phone number is then in remoteJidAlt (Baileys 7; senderPn before), when WhatsApp provides it.
function senderPhone(key) {
  const digits = (jid) => String(jid || '').split('@')[0].split(':')[0]
  const jid = key?.remoteJid || ''
  if (jid.endsWith('@lid')) {
    const pn = [key.remoteJidAlt, key.senderPn].find((j) => String(j || '').endsWith('@s.whatsapp.net'))
    return { phone: digits(pn) || digits(jid), isPhone: !!pn }
  }
  return { phone: digits(jid), isPhone: true }
}

// Someone asked not to be messaged. Remembered even if they are not (or no longer) a contact.
function optOut(db, value) {
  const phone = normalizePhone(value)
  if (!phone) return
  db.prepare('INSERT OR IGNORE INTO opt_outs (phone_number) VALUES (?)').run(phone)
  const matched = db.prepare(
    `UPDATE contacts SET is_subscribed = 0, opted_out_at = CURRENT_TIMESTAMP WHERE is_subscribed = 1 AND ${samePhoneSql('phone_number', '?1')}`
  ).run(phone).changes
  // Not a contact yet: add them as unsubscribed so they show up on the Unsubscribers page
  if (!matched && !db.prepare(`SELECT 1 FROM contacts WHERE ${samePhoneSql('phone_number', '?1')}`).get(phone))
    db.prepare("INSERT INTO contacts (name, phone_number, is_subscribed, opt_in_source, opted_out_at) VALUES ('', ?, 0, 'opt-out', CURRENT_TIMESTAMP)").run(phone)
}

function isUnsubscribed(db, value) {
  const phone = normalizePhone(value)
  if (!phone) return false
  return !!db.prepare(`SELECT 1 FROM opt_outs WHERE ${samePhoneSql('phone_number', '?1')}`).get(phone) ||
    db.prepare('SELECT is_subscribed FROM contacts WHERE phone_number = ?').get(phone)?.is_subscribed === 0
}

// The latest campaign this number was messaged by, if any
function lastCampaignFor(db, value) {
  const phone = normalizePhone(value)
  if (!phone) return null
  return db.prepare(
    `SELECT campaign_id FROM messages WHERE status = 'sent' AND campaign_id IS NOT NULL AND ${samePhoneSql('phone_number', '?1')} ORDER BY sent_at DESC LIMIT 1`
  ).get(phone)?.campaign_id || null
}

module.exports = { normalizePhone, samePhoneSql, senderPhone, optOut, isUnsubscribed, lastCampaignFor }
