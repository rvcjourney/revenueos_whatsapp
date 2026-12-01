/**
 * Data clean-up that runs once per database (tracked with PRAGMA user_version),
 * and the triggers that keep it clean afterwards.
 */
const path = require('path')
const fs = require('fs')
const { normalizePhone, samePhoneSql } = require('./phone')

const VERSION = 1

function migrate(db, file) {
  if (db.prepare('PRAGMA user_version').get().user_version >= VERSION) return

  const hasData = db.prepare('SELECT 1 FROM contacts UNION ALL SELECT 1 FROM messages LIMIT 1').get()
  if (hasData) {
    const backup = path.join(path.dirname(file), `database.before-v${VERSION}.db`)
    if (!fs.existsSync(backup)) db.prepare('VACUUM INTO ?').run(backup)
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    mergeContacts(db)
    const setPhone = db.prepare('UPDATE messages SET phone_number = ? WHERE phone_number = ?')
    for (const { phone_number: old } of db.prepare('SELECT DISTINCT phone_number FROM messages').all()) {
      const phone = normalizePhone(old)
      if (phone && phone !== old) setPhone.run(phone, old)
    }
    db.exec(`
      INSERT OR IGNORE INTO opt_outs (phone_number) SELECT phone_number FROM contacts WHERE is_subscribed = 0;
      UPDATE contacts  SET client_id = NULL WHERE client_id NOT IN (SELECT id FROM clients);
      UPDATE campaigns SET client_id = NULL WHERE client_id NOT IN (SELECT id FROM clients);
      UPDATE received_messages SET campaign_id = NULL WHERE campaign_id NOT IN (SELECT id FROM campaigns);
      PRAGMA user_version = ${VERSION};
    `)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

// Contacts that are the same number written differently become one. An opt-out always wins.
function mergeContacts(db) {
  const byPhone = new Map()
  for (const c of db.prepare('SELECT * FROM contacts ORDER BY id').all()) {
    const phone = normalizePhone(c.phone_number)
    if (!phone) continue // not a number at all; leave it for the user to fix
    byPhone.set(phone, [...(byPhone.get(phone) || []), c])
  }
  const del = db.prepare('DELETE FROM contacts WHERE id = ?')
  const upd = db.prepare('UPDATE contacts SET phone_number=?, name=?, email=?, group_tag=?, client_id=?, city=?, custom=?, is_subscribed=?, is_valid_whatsapp=? WHERE id=?')
  for (const [phone, rows] of byPhone) {
    if (rows.length === 1 && rows[0].phone_number === phone) continue
    const first = (k) => rows.map((r) => r[k]).find((v) => v !== null && v !== '') ?? null
    for (const r of rows.slice(1)) del.run(r.id)
    upd.run(phone, first('name'), first('email'), first('group_tag'), first('client_id'), first('city'), first('custom'),
      rows.some((r) => r.is_subscribed === 0) ? 0 : 1, Math.max(...rows.map((r) => r.is_valid_whatsapp ?? -1)), rows[0].id)
  }
}

function createTriggers(db) {
  const optedOut = `EXISTS (SELECT 1 FROM opt_outs o WHERE ${samePhoneSql('o.phone_number', 'NEW.phone_number')})`
  const nullIfMissing = (table, column, parent, when) => `
    CREATE TRIGGER IF NOT EXISTS ${table}_${column}_${when.split(' ')[0].toLowerCase()} AFTER ${when} ON ${table}
    WHEN NEW.${column} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${parent} WHERE id = NEW.${column})
    BEGIN UPDATE ${table} SET ${column} = NULL WHERE id = NEW.id; END;`

  db.exec(`
    -- References can't point at deleted records
    CREATE TRIGGER IF NOT EXISTS clients_deleted AFTER DELETE ON clients BEGIN
      UPDATE campaigns SET client_id = NULL WHERE client_id = OLD.id;
      UPDATE contacts  SET client_id = NULL WHERE client_id = OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS campaigns_deleted AFTER DELETE ON campaigns BEGIN
      UPDATE received_messages SET campaign_id = NULL WHERE campaign_id = OLD.id;
    END;
    ${['INSERT', 'UPDATE OF client_id'].map((w) =>
      nullIfMissing('contacts', 'client_id', 'clients', w) + nullIfMissing('campaigns', 'client_id', 'clients', w)).join('')}
    ${['INSERT', 'UPDATE OF campaign_id'].map((w) => nullIfMissing('received_messages', 'campaign_id', 'campaigns', w)).join('')}

    -- Opt-outs survive deleting, re-importing or renumbering a contact
    CREATE TRIGGER IF NOT EXISTS contacts_optout_insert AFTER INSERT ON contacts BEGIN
      INSERT OR IGNORE INTO opt_outs (phone_number) SELECT NEW.phone_number WHERE NEW.is_subscribed = 0;
      UPDATE contacts SET is_subscribed = 0 WHERE id = NEW.id AND is_subscribed = 1 AND ${optedOut};
    END;
    CREATE TRIGGER IF NOT EXISTS contacts_optout_phone AFTER UPDATE OF phone_number ON contacts
    WHEN NEW.phone_number <> OLD.phone_number BEGIN
      UPDATE contacts SET is_subscribed = 0 WHERE id = NEW.id AND is_subscribed = 1 AND ${optedOut};
    END;
    CREATE TRIGGER IF NOT EXISTS contacts_optout_off AFTER UPDATE OF is_subscribed ON contacts
    WHEN NEW.is_subscribed = 0 AND OLD.is_subscribed <> 0 BEGIN
      INSERT OR IGNORE INTO opt_outs (phone_number) VALUES (NEW.phone_number);
    END;
    CREATE TRIGGER IF NOT EXISTS contacts_optout_on AFTER UPDATE OF is_subscribed ON contacts
    WHEN NEW.is_subscribed = 1 AND OLD.is_subscribed = 0 BEGIN
      DELETE FROM opt_outs WHERE ${samePhoneSql('phone_number', 'NEW.phone_number')};
    END;
  `)
}

module.exports = { migrate, createTriggers }
