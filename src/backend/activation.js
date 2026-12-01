const os = require('os')
const crypto = require('crypto')
const nodemailer = require('nodemailer')
// config.js is private and not in Git. Only the desktop license needs it; without it no key is valid.
function loadConfig() {
  try {
    return require('./config')
  } catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND') throw e
    return { LICENSE_SECRET: process.env.LICENSE_SECRET || crypto.randomBytes(32).toString('hex'), smtp: { auth: {} }, developerEmail: '' }
  }
}
const { LICENSE_SECRET, smtp, developerEmail } = loadConfig()

// ─── Machine fingerprint ─────────────────────────────────────────────────────

function getMachineId() {
  const ifaces = Object.values(os.networkInterfaces()).flat()
  const macs = ifaces
    .filter((i) => !i.internal && i.mac && i.mac !== '00:00:00:00:00:00')
    .map((i) => i.mac)
    .sort() // sort so order of interfaces doesn't matter
  const mac = macs[0] || 'no-mac'
  const raw = [os.hostname(), os.platform(), os.arch(), mac].join('|')
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 20).toUpperCase()
}

// ─── License key (machine-tied HMAC) ─────────────────────────────────────────

function generateLicenseKey(machineId) {
  const h = crypto.createHmac('sha256', LICENSE_SECRET).update(machineId.toUpperCase()).digest('hex')
  const p = h.slice(0, 16).toUpperCase()
  return `WAM-${p.slice(0, 4)}-${p.slice(4, 8)}-${p.slice(8, 12)}-${p.slice(12, 16)}`
}

function validateLicenseKey(key, machineId) {
  const expected = generateLicenseKey(machineId)
  try {
    const a = Buffer.from(key.trim().toUpperCase().padEnd(expected.length, ' '))
    const b = Buffer.from(expected.padEnd(key.trim().toUpperCase().length, ' '))
    // Lengths must match first (timing-safe comparison requires equal lengths)
    if (key.trim().toUpperCase().length !== expected.length) return false
    return crypto.timingSafeEqual(Buffer.from(key.trim().toUpperCase()), Buffer.from(expected))
  } catch {
    return false
  }
}

// ─── OTP store (database-backed, survives backend restarts) ─────────────────
// Stored in the settings table under key 'pending_otp' as JSON.
// Expires in 30 minutes.

function createOTP(machineId, userInfo) {
  const { getMainDb } = require('./database')
  const otp = Math.floor(100000 + Math.random() * 900000).toString()
  const expires = Date.now() + 30 * 60 * 1000
  const data = JSON.stringify({ machineId, otp, userInfo, expires })
  getMainDb().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pending_otp', ?)").run(data)
  return otp
}

function verifyOTP(machineId, inputOtp) {
  const { getMainDb } = require('./database')
  const row = getMainDb().prepare("SELECT value FROM settings WHERE key = 'pending_otp'").get()
  if (!row) return false

  let entry
  try { entry = JSON.parse(row.value) } catch { return false }

  if (entry.machineId !== machineId) return false
  if (Date.now() > entry.expires) {
    getMainDb().prepare("DELETE FROM settings WHERE key = 'pending_otp'").run()
    return false
  }

  const match = entry.otp === String(inputOtp).trim()
  if (match) getMainDb().prepare("DELETE FROM settings WHERE key = 'pending_otp'").run()
  return match
}

// ─── Email sender ─────────────────────────────────────────────────────────────

async function sendActivationRequestToDeveloper(machineId, userInfo, otp) {
  const transporter = nodemailer.createTransport(smtp)

  await transporter.sendMail({
    from: `"WAMarketer Pro" <${smtp.auth.user}>`,
    to: developerEmail,
    subject: `🔐 Activation Request — WAMarketer Pro`,
    html: `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:520px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
        <div style="background:#0f172a;padding:24px 28px;display:flex;align-items:center;gap:12px;">
          <div style="width:40px;height:40px;background:#25D366;border-radius:10px;display:flex;align-items:center;justify-content:center;">
            <span style="color:#fff;font-size:22px;font-weight:900;">W</span>
          </div>
          <div>
            <h2 style="margin:0;color:#fff;font-size:18px;">WAMarketer Pro</h2>
            <p style="margin:0;color:#94a3b8;font-size:12px;">New Activation Request</p>
          </div>
        </div>

        <div style="padding:24px 28px;">
          <p style="margin:0 0 16px;color:#475569;font-size:14px;">
            Someone is requesting activation on a new machine. Review and share the OTP only with legitimate users.
          </p>

          <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:20px;">
            <tr style="background:#f8fafc;">
              <td style="padding:10px 14px;font-weight:600;color:#374151;border:1px solid #e2e8f0;width:130px;">Name</td>
              <td style="padding:10px 14px;color:#111827;border:1px solid #e2e8f0;">${escapeHtml(userInfo.name || '—')}</td>
            </tr>
            <tr>
              <td style="padding:10px 14px;font-weight:600;color:#374151;border:1px solid #e2e8f0;">Contact</td>
              <td style="padding:10px 14px;color:#111827;border:1px solid #e2e8f0;">${escapeHtml(userInfo.contact || '—')}</td>
            </tr>
            <tr style="background:#f8fafc;">
              <td style="padding:10px 14px;font-weight:600;color:#374151;border:1px solid #e2e8f0;">Machine ID</td>
              <td style="padding:10px 14px;font-family:monospace;font-size:12px;color:#6366f1;border:1px solid #e2e8f0;">${machineId}</td>
            </tr>
            <tr>
              <td style="padding:10px 14px;font-weight:600;color:#374151;border:1px solid #e2e8f0;">Requested At</td>
              <td style="padding:10px 14px;color:#111827;border:1px solid #e2e8f0;">${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</td>
            </tr>
          </table>

          <div style="background:#f0fdf4;border:2px solid #25D366;border-radius:10px;padding:20px 24px;text-align:center;">
            <p style="margin:0 0 8px;color:#15803d;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:1px;">
              One-Time Activation Code · Valid 30 Minutes
            </p>
            <div style="font-size:40px;font-weight:900;letter-spacing:12px;color:#16a34a;font-family:monospace;">
              ${otp}
            </div>
          </div>

          <p style="margin:16px 0 0;color:#94a3b8;font-size:12px;line-height:1.6;">
            Share this code with the user <em>only if they are a legitimate licensee</em>.
            The code expires in 30 minutes and is tied to this specific machine.
          </p>
        </div>
      </div>
    `,
  })
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

module.exports = {
  getMachineId,
  generateLicenseKey,
  validateLicenseKey,
  createOTP,
  verifyOTP,
  sendActivationRequestToDeveloper,
}
