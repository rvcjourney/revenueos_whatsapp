/**
 * Per-user workspaces (web version).
 *
 * Every user gets a private directory: <data>/workspaces/<userId>/{database.db,uploads,sessions}.
 * The current user travels with the async call chain (AsyncLocalStorage), so getDb() and the
 * in-memory maps resolve to that user's data. With no current user it throws: it must never fall
 * back to shared data.
 *
 * Desktop mode is single-workspace: everything lives directly in <data>.
 */
const { AsyncLocalStorage } = require('async_hooks')
const path = require('path')
const fs = require('fs')

const storage = new AsyncLocalStorage()

// The web version (Docker / dev:web) runs without desktop license activation
const isMultiUser = () => process.env.SKIP_ACTIVATION === '1'

const baseDir = () => process.env.USER_DATA_PATH || path.join(__dirname, '../..')

function assertId(id) {
  if (!Number.isInteger(id) || id <= 0) throw new Error('Invalid workspace')
  return id
}

function runInWorkspace(userId, fn) {
  if (!isMultiUser()) return fn()
  return storage.run(assertId(Number(userId)), fn)
}

// The current user's id, or null in desktop mode
function currentWorkspace() {
  if (!isMultiUser()) return null
  return assertId(storage.getStore())
}

function dataDir(userId) {
  if (!isMultiUser()) return baseDir()
  const id = userId === undefined ? currentWorkspace() : assertId(Number(userId))
  return path.join(baseDir(), 'workspaces', String(id))
}

function ensure(dir) {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const uploadsDir    = (userId) => ensure(path.join(dataDir(userId), 'uploads'))
const uploadsTmpDir = (userId) => ensure(path.join(dataDir(userId), 'uploads', 'tmp'))

// Device/campaign ids repeat across workspaces, so in-memory maps need a scoped key
function scopedKey(id) {
  const ws = currentWorkspace()
  return ws === null ? id : `${ws}:${id}`
}

// Returns fn bound to the current workspace, for event emitters that lose async context
function bindWorkspace(fn) {
  const ws = currentWorkspace()
  return (...args) => (ws === null ? fn(...args) : runInWorkspace(ws, () => fn(...args)))
}

// Multer resumes the request outside our async context, so re-enter the workspace after it
function keepWorkspace(middleware) {
  return (req, res, next) => middleware(req, res, (err) => {
    if (!isMultiUser()) return next(err)
    runInWorkspace(req.user.userId, () => next(err))
  })
}

module.exports = {
  isMultiUser, runInWorkspace, currentWorkspace, baseDir, dataDir,
  uploadsDir, uploadsTmpDir, scopedKey, bindWorkspace, keepWorkspace,
}
