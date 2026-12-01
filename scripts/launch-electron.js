// Wrapper that strips ELECTRON_RUN_AS_NODE before spawning Electron.
// VS Code sets this env var for its own processes; inheriting it breaks Electron app mode.
const { spawn } = require('child_process')
const path = require('path')
const electronPath = require('electron')

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env,
  cwd: path.join(__dirname, '..'),
})

child.on('close', (code) => process.exit(code ?? 0))
child.on('error', (e) => { console.error('Electron spawn error:', e); process.exit(1) })
