/**
 * License Key Generator — WAMarketer Pro
 *
 * Usage:
 *   node scripts/generate-key.js <MACHINE_ID>
 *
 * The Machine ID is shown on the Activation screen of the app.
 * Run this from the project root to get the license key for a specific machine.
 */
const { generateLicenseKey } = require('../src/backend/activation')

const machineId = (process.argv[2] || '').trim().toUpperCase()

if (!machineId) {
  console.error('\n  Usage: node scripts/generate-key.js <MACHINE_ID>\n')
  console.error('  The Machine ID is displayed on the app\'s Activation screen.\n')
  process.exit(1)
}

const key = generateLicenseKey(machineId)
console.log('\n  ─────────────────────────────────────────')
console.log('  WAMarketer Pro — License Key Generator')
console.log('  ─────────────────────────────────────────')
console.log(`  Machine ID  : ${machineId}`)
console.log(`  License Key : ${key}`)
console.log('  ─────────────────────────────────────────\n')
