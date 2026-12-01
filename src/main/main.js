const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require('electron')
const path = require('path')
const { spawn } = require('child_process')
const fs = require('fs')

let mainWindow
let backendProcess
let isDev = true // resolved properly inside app.whenReady()

// Ensure required directories exist
function ensureDirs() {
  const base = isDev ? path.join(__dirname, '../..') : app.getPath('userData')
  const dirs = [
    path.join(base, 'uploads'),
    path.join(base, 'sessions'),
    path.join(base, 'uploads', 'tmp'),
  ]
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'WAMarketer Pro',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
      webSecurity: false, // allow localhost:3001 API calls from renderer
    },
    backgroundColor: '#f8fafc',
    show: false,
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173')
    // Uncomment to open DevTools automatically:
    // mainWindow.webContents.openDevTools()
  } else {
    mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'))
  }

  Menu.setApplicationMenu(null)

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
}

function startBackend() {
  // Only spawn backend in production — in dev, concurrently starts it
  if (isDev) return

  const backendPath = path.join(app.getAppPath(), 'src/backend/server.js')
  if (!fs.existsSync(backendPath)) {
    console.error('Backend not found at:', backendPath)
    return
  }

  // Write backend logs to userData so errors are diagnosable from packaged app
  const logPath = path.join(app.getPath('userData'), 'backend.log')
  const logStream = fs.createWriteStream(logPath, { flags: 'a' })
  logStream.write(`\n--- Backend start ${new Date().toISOString()} ---\n`)

  // --experimental-sqlite: required for node:sqlite in Node.js 22.5–22.14 (Electron 42 embeds ~22.12).
  // NODE_NO_WARNINGS suppresses the "experimental feature" console noise.
  backendProcess = spawn(process.execPath, ['--experimental-sqlite', backendPath], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      NODE_NO_WARNINGS: '1',
      USER_DATA_PATH: app.getPath('userData'),
      APP_PATH: app.getAppPath(),
    },
    cwd: app.getAppPath(),
  })

  backendProcess.stdout.on('data', (d) => { logStream.write(d); console.log('[Backend]', d.toString().trim()) })
  backendProcess.stderr.on('data', (d) => { logStream.write(d); console.error('[Backend ERR]', d.toString().trim()) })
  backendProcess.on('error', (e) => { logStream.write(`Spawn error: ${e}\n`); console.error('Backend spawn error:', e) })
  backendProcess.on('exit', (code) => {
    logStream.write(`Backend exit code: ${code}\n`)
    if (code !== 0 && code !== null) console.error(`Backend exited with code ${code}`)
  })
}

// One-shot health ping — resolves true/false within timeoutMs.
function pingBackend(timeoutMs = 1500) {
  const http = require('http')
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:3001/api/health', (res) => {
      resolve(res.statusCode === 200)
    })
    req.on('error', () => resolve(false))
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve(false) })
  })
}

// Poll the backend health endpoint until it responds or timeout is reached.
function waitForBackend(maxWaitMs = 30000) {
  const http = require('http')
  return new Promise((resolve) => {
    const start = Date.now()
    function attempt() {
      http.get('http://127.0.0.1:3001/api/health', (res) => {
        if (res.statusCode === 200) return resolve(true)
        retry()
      }).on('error', retry).setTimeout(1000, function () { this.destroy(); retry() })
    }
    function retry() {
      if (Date.now() - start >= maxWaitMs) return resolve(false)
      setTimeout(attempt, 400)
    }
    attempt()
  })
}

app.whenReady().then(async () => {
  isDev = !app.isPackaged
  ensureDirs()

  if (isDev) {
    // Dev: backend already running via concurrently — short wait is fine
    await new Promise((r) => setTimeout(r, 500))
  } else {
    // Prod: if a backend is already responding (previous instance, stale process),
    // reuse it instead of spawning a new one that would crash with EADDRINUSE.
    const alreadyUp = await pingBackend(1500)
    if (alreadyUp) {
      console.log('[Main] Backend already running — reusing existing process')
    } else {
      startBackend()
      const ready = await waitForBackend(30000)
      if (!ready) console.error('Backend did not respond within 30 seconds')
    }
  }

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (backendProcess) backendProcess.kill('SIGTERM')
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  if (backendProcess) backendProcess.kill('SIGTERM')
})

// IPC handlers
ipcMain.handle('open-file-dialog', (event, options) => dialog.showOpenDialog(mainWindow, options))
ipcMain.handle('save-file-dialog', (event, options) => dialog.showSaveDialog(mainWindow, options))
ipcMain.handle('get-version', () => app.getVersion())
