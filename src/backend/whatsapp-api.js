/**
 * Meta WhatsApp Cloud API — Core sending functions
 * API Reference: https://developers.facebook.com/docs/whatsapp/cloud-api
 */
require('dotenv').config()
const axios = require('axios')

const BASE_URL = 'https://graph.facebook.com/v19.0'

function getCredentials() {
  const { getDb } = require('./database')
  const env = require('./workspace').isMultiUser() ? {} : process.env
  const db = getDb()
  const row = db.prepare("SELECT * FROM api_credentials ORDER BY id DESC LIMIT 1").get()
  return {
    accessToken:   row?.access_token   || env.WHATSAPP_ACCESS_TOKEN || '',
    phoneNumberId: row?.phone_number_id || env.WHATSAPP_PHONE_NUMBER_ID || '',
    wabaId:        row?.waba_id        || env.WHATSAPP_BUSINESS_ACCOUNT_ID || '',
  }
}

function apiClient() {
  const { accessToken } = getCredentials()
  return axios.create({
    baseURL: BASE_URL,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    timeout: 30000,
  })
}

// Format phone number — ensure it starts with country code, no +
function formatPhone(phone) {
  return String(phone).replace(/\D/g, '').replace(/^0+/, '')
}

// ─── Send Text Message ────────────────────────────────────────────────────────
async function sendTextMessage(to, message) {
  const { phoneNumberId } = getCredentials()
  if (!phoneNumberId) throw new Error('Phone Number ID not configured. Go to API Setup.')
  const res = await apiClient().post(`/${phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: formatPhone(to),
    type: 'text',
    text: { body: message, preview_url: false },
  })
  return res.data // { messages: [{ id }] }
}

// ─── Send Template Message ────────────────────────────────────────────────────
async function sendTemplateMessage(to, templateName, languageCode = 'en', components = []) {
  const { phoneNumberId } = getCredentials()
  if (!phoneNumberId) throw new Error('Phone Number ID not configured.')
  const res = await apiClient().post(`/${phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    to: formatPhone(to),
    type: 'template',
    template: {
      name: templateName,
      language: { code: languageCode },
      components,
    },
  })
  return res.data
}

// ─── Send Media Message ───────────────────────────────────────────────────────
async function sendMediaMessage(to, mediaType, mediaUrl, caption = '') {
  const { phoneNumberId } = getCredentials()
  if (!phoneNumberId) throw new Error('Phone Number ID not configured.')
  const validTypes = ['image', 'document', 'video', 'audio', 'sticker']
  if (!validTypes.includes(mediaType)) throw new Error(`Invalid media type: ${mediaType}`)
  const mediaObj = { link: mediaUrl }
  if (caption && mediaType !== 'audio' && mediaType !== 'sticker') mediaObj.caption = caption
  const res = await apiClient().post(`/${phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    to: formatPhone(to),
    type: mediaType,
    [mediaType]: mediaObj,
  })
  return res.data
}

// ─── Send Interactive Button Message ─────────────────────────────────────────
async function sendInteractiveMessage(to, bodyText, buttons) {
  const { phoneNumberId } = getCredentials()
  if (!phoneNumberId) throw new Error('Phone Number ID not configured.')
  if (!buttons?.length || buttons.length > 3) throw new Error('Buttons: 1–3 required')
  const res = await apiClient().post(`/${phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    to: formatPhone(to),
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: bodyText },
      action: {
        buttons: buttons.map((b, i) => ({
          type: 'reply',
          reply: { id: b.id || `btn_${i}`, title: String(b.title).slice(0, 20) },
        })),
      },
    },
  })
  return res.data
}

// ─── Send List Message ────────────────────────────────────────────────────────
async function sendListMessage(to, headerText, bodyText, buttonText, sections) {
  const { phoneNumberId } = getCredentials()
  if (!phoneNumberId) throw new Error('Phone Number ID not configured.')
  const res = await apiClient().post(`/${phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    to: formatPhone(to),
    type: 'interactive',
    interactive: {
      type: 'list',
      header: { type: 'text', text: headerText },
      body: { text: bodyText },
      action: { button: buttonText, sections },
    },
  })
  return res.data
}

// ─── Upload Media ─────────────────────────────────────────────────────────────
async function uploadMedia(filePath, mimeType) {
  const { phoneNumberId, accessToken } = getCredentials()
  if (!phoneNumberId) throw new Error('Phone Number ID not configured.')
  const fs = require('fs')
  const FormData = require('form-data')
  const form = new FormData()
  form.append('file', fs.createReadStream(filePath), { contentType: mimeType })
  form.append('type', mimeType)
  form.append('messaging_product', 'whatsapp')
  const res = await axios.post(`${BASE_URL}/${phoneNumberId}/media`, form, {
    headers: { ...form.getHeaders(), Authorization: `Bearer ${accessToken}` },
    timeout: 60000,
  })
  return res.data.id // media_id
}

// ─── Get Message Status ───────────────────────────────────────────────────────
async function getMessageStatus(messageId) {
  const { accessToken } = getCredentials()
  const res = await axios.get(`${BASE_URL}/${messageId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  return res.data
}

// ─── Test API Connection ──────────────────────────────────────────────────────
async function testConnection() {
  const { phoneNumberId, accessToken } = getCredentials()
  if (!phoneNumberId || !accessToken) throw new Error('Credentials not configured.')
  const res = await axios.get(`${BASE_URL}/${phoneNumberId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    params: { fields: 'display_phone_number,verified_name,quality_rating,platform_type' },
  })
  return res.data
}

// ─── Get Business Profile ─────────────────────────────────────────────────────
async function getBusinessProfile() {
  const { phoneNumberId } = getCredentials()
  const res = await apiClient().get(`/${phoneNumberId}/whatsapp_business_profile`, {
    params: { fields: 'about,address,description,email,profile_picture_url,websites,vertical' },
  })
  return res.data.data?.[0] || {}
}

// ─── Mark Message as Read ─────────────────────────────────────────────────────
async function markMessageRead(messageId) {
  const { phoneNumberId } = getCredentials()
  await apiClient().post(`/${phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    status: 'read',
    message_id: messageId,
  })
}

module.exports = {
  sendTextMessage,
  sendTemplateMessage,
  sendMediaMessage,
  sendInteractiveMessage,
  sendListMessage,
  uploadMedia,
  getMessageStatus,
  testConnection,
  getBusinessProfile,
  markMessageRead,
  formatPhone,
}
