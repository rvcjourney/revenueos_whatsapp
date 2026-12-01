/**
 * Unit tests for src/backend/activation.js
 * Tests machine fingerprint, license key generation/validation, and OTP flow.
 * OTP tests require a DB so USER_DATA_PATH is set to a temp dir first.
 */
const os   = require('os')
const path = require('path')
const fs   = require('fs')
const crypto = require('crypto')

// --- DB isolation for OTP tests ---
const TEST_DIR = path.join(os.tmpdir(), `watest_act_${crypto.randomBytes(4).toString('hex')}`)
fs.mkdirSync(TEST_DIR, { recursive: true })
process.env.USER_DATA_PATH = TEST_DIR

const { getMachineId, generateLicenseKey, validateLicenseKey, createOTP, verifyOTP } =
  require('../../src/backend/activation')

afterAll(() => {
  try { fs.rmSync(TEST_DIR, { recursive: true, force: true }) } catch {}
})

describe('getMachineId', () => {
  test('returns a 20-character uppercase hex string', () => {
    const id = getMachineId()
    expect(id).toHaveLength(20)
    expect(id).toBe(id.toUpperCase())
    expect(/^[A-F0-9]+$/.test(id)).toBe(true)
  })

  test('is deterministic — same value on repeated calls', () => {
    expect(getMachineId()).toBe(getMachineId())
  })
})

describe('generateLicenseKey', () => {
  test('format is WAM-XXXX-XXXX-XXXX-XXXX (uppercase hex groups)', () => {
    const key = generateLicenseKey('TESTMACHINEID12345X')
    expect(key).toMatch(/^WAM-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/)
  })

  test('is deterministic for the same machine ID', () => {
    const id = 'STABLEMACHINEIDABCDE'
    expect(generateLicenseKey(id)).toBe(generateLicenseKey(id))
  })

  test('different machine IDs produce different keys', () => {
    expect(generateLicenseKey('MACHINE_AAAAAAAAAA')).not.toBe(generateLicenseKey('MACHINE_BBBBBBBBBB'))
  })
})

describe('validateLicenseKey', () => {
  const machineId = getMachineId()
  const correctKey = generateLicenseKey(machineId)

  test('correct key for the current machine returns true', () => {
    expect(validateLicenseKey(correctKey, machineId)).toBe(true)
  })

  test('wrong key returns false', () => {
    expect(validateLicenseKey('WAM-DEAD-BEEF-DEAD-BEEF', machineId)).toBe(false)
  })

  test('empty string returns false', () => {
    expect(validateLicenseKey('', machineId)).toBe(false)
  })

  test('lowercase of correct key is also accepted (case-insensitive)', () => {
    expect(validateLicenseKey(correctKey.toLowerCase(), machineId)).toBe(true)
  })

  test('key with extra chars appended returns false', () => {
    expect(validateLicenseKey(correctKey + 'X', machineId)).toBe(false)
  })

  test('key for a different machine ID returns false', () => {
    const otherKey = generateLicenseKey('DIFFERENTMACHINEXXX')
    expect(validateLicenseKey(otherKey, machineId)).toBe(false)
  })
})

describe('OTP flow (createOTP / verifyOTP)', () => {
  test('verifyOTP returns true for the correct OTP on the correct machine', () => {
    const id = getMachineId()
    const otp = createOTP(id, { name: 'Test User', contact: '9999999999' })
    expect(verifyOTP(id, otp)).toBe(true)
  })

  test('verifyOTP returns false for a wrong OTP', () => {
    const id = getMachineId()
    createOTP(id, { name: 'Test', contact: '' })
    expect(verifyOTP(id, '000000')).toBe(false)
  })

  test('verifyOTP returns false for a different machine ID', () => {
    const id = getMachineId()
    const otp = createOTP(id, { name: 'Test', contact: '' })
    expect(verifyOTP('DIFFERENTMACHINEIDXX', otp)).toBe(false)
  })

  test('OTP is consumed after one successful verification (single-use)', () => {
    const id = getMachineId()
    const otp = createOTP(id, { name: 'Test', contact: '' })
    expect(verifyOTP(id, otp)).toBe(true)
    // Second attempt with same OTP must fail (entry deleted)
    expect(verifyOTP(id, otp)).toBe(false)
  })
})
