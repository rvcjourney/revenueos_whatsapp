/**
 * Meta WhatsApp Template Management
 * Create, fetch, sync, delete templates via WhatsApp Business Management API
 */
require('dotenv').config()
const axios = require('axios')
const { getDb } = require('./database')

const BASE_URL = 'https://graph.facebook.com/v19.0'

function getCreds() {
  const env = require('./workspace').isMultiUser() ? {} : process.env
  const db  = getDb()
  const row = db.prepare("SELECT * FROM api_credentials ORDER BY id DESC LIMIT 1").get()
  return {
    accessToken: row?.access_token   || env.WHATSAPP_ACCESS_TOKEN || '',
    wabaId:      row?.waba_id        || env.WHATSAPP_BUSINESS_ACCOUNT_ID || '',
  }
}

function client() {
  const { accessToken } = getCreds()
  return axios.create({
    baseURL: BASE_URL,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    timeout: 30000,
  })
}

// ─── Get all templates from Meta ──────────────────────────────────────────────
async function getTemplatesFromMeta() {
  const { wabaId } = getCreds()
  if (!wabaId) throw new Error('WABA ID not configured.')
  const res = await client().get(`/${wabaId}/message_templates`, {
    params: { limit: 100, fields: 'name,status,category,language,components,id' },
  })
  return res.data.data || []
}

// ─── Sync Meta templates to local DB ─────────────────────────────────────────
async function syncTemplates() {
  const metaTemplates = await getTemplatesFromMeta()
  const db = getDb()
  let synced = 0

  for (const t of metaTemplates) {
    const components  = t.components || []
    const header      = components.find((c) => c.type === 'HEADER')
    const body        = components.find((c) => c.type === 'BODY')
    const footer      = components.find((c) => c.type === 'FOOTER')
    const buttons     = components.find((c) => c.type === 'BUTTONS')
    const bodyText    = body?.text || ''
    const varCount    = (bodyText.match(/\{\{\d+\}\}/g) || []).length

    const existing = db.prepare("SELECT id FROM templates WHERE meta_template_name=?").get(t.name)
    if (existing) {
      db.prepare(`
        UPDATE templates SET
          meta_template_status=?, category=?, language_code=?,
          header_type=?, header_content=?, footer_text=?,
          buttons_json=?, variables_count=?, last_synced_at=CURRENT_TIMESTAMP
        WHERE meta_template_name=?
      `).run(
        t.status, t.category, t.language,
        header?.format || 'NONE', header?.text || header?.example?.header_url?.[0] || '',
        footer?.text || '',
        buttons ? JSON.stringify(buttons.buttons) : null,
        varCount, t.name,
      )
    } else {
      db.prepare(`
        INSERT INTO templates
          (name, message_text, meta_template_name, meta_template_status, category,
           language_code, header_type, header_content, footer_text, buttons_json,
           variables_count, last_synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      `).run(
        t.name, bodyText, t.name, t.status, t.category,
        t.language,
        header?.format || 'NONE', header?.text || '',
        footer?.text || '',
        buttons ? JSON.stringify(buttons.buttons) : null,
        varCount,
      )
    }
    synced++
  }

  return { synced, total: metaTemplates.length }
}

// ─── Create template on Meta ──────────────────────────────────────────────────
async function createTemplate({ name, category, language, header, body, footer, buttons }) {
  const { wabaId } = getCreds()
  if (!wabaId) throw new Error('WABA ID not configured.')

  const components = []

  if (header?.type && header.type !== 'NONE') {
    const headerComp = { type: 'HEADER', format: header.type }
    if (header.type === 'TEXT') headerComp.text = header.text
    else headerComp.example = { header_url: [header.url || ''] }
    components.push(headerComp)
  }

  components.push({ type: 'BODY', text: body })

  if (footer) components.push({ type: 'FOOTER', text: footer })

  if (buttons?.length) {
    components.push({
      type: 'BUTTONS',
      buttons: buttons.map((b) => {
        if (b.type === 'QUICK_REPLY') return { type: 'QUICK_REPLY', text: b.text }
        if (b.type === 'URL')         return { type: 'URL', text: b.text, url: b.url }
        if (b.type === 'PHONE')       return { type: 'PHONE_NUMBER', text: b.text, phone_number: b.phone }
        return { type: 'QUICK_REPLY', text: b.text }
      }),
    })
  }

  const res = await client().post(`/${wabaId}/message_templates`, {
    name: name.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''),
    category,
    language,
    components,
  })

  // Save to local DB as PENDING
  const db = getDb()
  const varCount = (body.match(/\{\{\d+\}\}/g) || []).length
  db.prepare(`
    INSERT OR REPLACE INTO templates
      (name, message_text, meta_template_name, meta_template_status, category,
       language_code, header_type, header_content, footer_text, buttons_json, variables_count)
    VALUES (?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?)
  `).run(
    name, body, name.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''),
    category, language,
    header?.type || 'NONE', header?.text || '',
    footer || '',
    buttons?.length ? JSON.stringify(buttons) : null,
    varCount,
  )

  return res.data
}

// ─── Delete template from Meta ────────────────────────────────────────────────
async function deleteTemplate(templateName) {
  const { wabaId } = getCreds()
  if (!wabaId) throw new Error('WABA ID not configured.')
  await client().delete(`/${wabaId}/message_templates`, { params: { name: templateName } })
  const db = getDb()
  db.prepare("DELETE FROM templates WHERE meta_template_name=?").run(templateName)
}

// ─── Get local templates (with Meta status) ───────────────────────────────────
function getLocalTemplates() {
  const db = getDb()
  return db.prepare('SELECT * FROM templates ORDER BY created_at DESC').all()
}

module.exports = { getTemplatesFromMeta, syncTemplates, createTemplate, deleteTemplate, getLocalTemplates }
