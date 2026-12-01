/**
 * Set a new random password for a user (there is no email-based reset).
 *   Docker: docker exec wamarketer-pro node --experimental-sqlite src/backend/reset-password.js you@example.com
 *   Local:  node src/backend/reset-password.js you@example.com
 */
const crypto = require('crypto')
const { getMainDb } = require('./database')
const { hashPassword } = require('./routes/users')

const email = String(process.argv[2] || '').trim().toLowerCase()
const db = getMainDb()
const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email)
if (!user) {
  console.error('No user with that email. Usage: reset-password.js <email>')
  process.exit(1)
}
const password = crypto.randomBytes(9).toString('base64url')
db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), user.id)
db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(user.id)
console.log(`New password for ${email}: ${password}\nSign in with it, then change it in Settings.`)
