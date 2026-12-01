/**
 * Unit tests for hashPassword / verifyPassword exported from routes/users.js.
 * No DB required — pure crypto functions.
 */
const crypto = require('crypto')
const { hashPassword, verifyPassword } = require('../../src/backend/routes/users')

describe('hashPassword', () => {
  test('returns a string starting with "scrypt:"', () => {
    expect(hashPassword('anypassword')).toMatch(/^scrypt:/)
  })

  test('produces exactly 3 colon-separated segments: scrypt:<salt>:<hash>', () => {
    const parts = hashPassword('test').split(':')
    expect(parts).toHaveLength(3)
    expect(parts[0]).toBe('scrypt')
    expect(parts[1]).toHaveLength(32)  // 16 random bytes = 32 hex chars
    expect(parts[2]).toHaveLength(128) // 64 bytes scrypt output = 128 hex chars
  })

  test('same password hashes differently each call (random salt)', () => {
    const h1 = hashPassword('samepassword')
    const h2 = hashPassword('samepassword')
    expect(h1).not.toBe(h2)
    // Salts must differ
    expect(h1.split(':')[1]).not.toBe(h2.split(':')[1])
  })
})

describe('verifyPassword — scrypt hashes', () => {
  test('correct password returns true', () => {
    const hash = hashPassword('correctpass')
    expect(verifyPassword('correctpass', hash)).toBe(true)
  })

  test('wrong password returns false', () => {
    const hash = hashPassword('correctpass')
    expect(verifyPassword('wrongpass', hash)).toBe(false)
  })

  test('empty string against non-empty hash returns false', () => {
    const hash = hashPassword('something')
    expect(verifyPassword('', hash)).toBe(false)
  })
})

describe('verifyPassword — legacy SHA-256 hashes', () => {
  // The default admin user is seeded with a SHA-256 hash of 'admin123'
  const sha256Hash = (pw) => crypto.createHash('sha256').update(pw).digest('hex')

  test('correct password against SHA-256 hash returns true', () => {
    expect(verifyPassword('admin123', sha256Hash('admin123'))).toBe(true)
  })

  test('wrong password against SHA-256 hash returns false', () => {
    expect(verifyPassword('wrongpass', sha256Hash('admin123'))).toBe(false)
  })

  test('does not confuse scrypt format with SHA-256 format', () => {
    // SHA-256 hash never starts with "scrypt:" so the branch is taken correctly
    const legacyHash = sha256Hash('mypassword')
    expect(legacyHash.startsWith('scrypt:')).toBe(false)
    expect(verifyPassword('mypassword', legacyHash)).toBe(true)
  })
})
