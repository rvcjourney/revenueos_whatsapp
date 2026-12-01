import React, { useState, useEffect, useCallback, createContext, useContext, Component } from 'react'
import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import Sidebar from './components/Sidebar'
import Topbar from './components/Topbar'
import LoginScreen from './components/LoginScreen'
import ActivationScreen from './components/ActivationScreen'
import Dashboard from './pages/Dashboard'
import Devices from './pages/Devices'
import SendMessage from './pages/SendMessage'
import Contacts from './pages/Contacts'
import Templates from './pages/Templates'
import Campaigns from './pages/Campaigns'
import AutoReply from './pages/AutoReply'
import WelcomeMessage from './pages/WelcomeMessage'
import Scheduler from './pages/Scheduler'
import NumberFilter from './pages/NumberFilter'
import Unsubscribers from './pages/Unsubscribers'
import MediaLibrary from './pages/MediaLibrary'
import Reports from './pages/Reports'
import ReceivedMessages from './pages/ReceivedMessages'
import Settings from './pages/Settings'
import Clients from './pages/Clients'
import ApiSetup from './pages/ApiSetup'
import TemplateManager from './pages/TemplateManager'
import Analytics from './pages/Analytics'
import { META_API } from './features'

// Web (Docker) and Vite dev: same-origin relative paths (Vite proxies to the backend).
// Packaged Electron loads from file:, so it needs the absolute backend URL.
const _isFileProtocol = typeof window !== 'undefined' && window.location.protocol === 'file:'
export const API_URL = _isFileProtocol ? 'http://127.0.0.1:3001' : ''

class ErrorBoundary extends Component {
  state = { error: null }
  static getDerivedStateFromError(e) { return { error: e } }
  render() {
    if (this.state.error) {
      return (
        <div className="flex flex-col items-center justify-center h-full p-10 text-center">
          <div className="w-14 h-14 bg-red-100 rounded-2xl flex items-center justify-center mb-4">
            <span className="text-2xl">⚠️</span>
          </div>
          <p className="font-bold text-slate-800 text-lg mb-2">Something went wrong</p>
          <p className="text-sm text-slate-500 mb-5 max-w-sm">{this.state.error.message}</p>
          <button onClick={() => this.setState({ error: null })} className="px-4 py-2 bg-[#25D366] text-white rounded-xl text-sm font-semibold hover:bg-[#20bc59]">
            Try again
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

// Module-level auth token — shared across all api() calls without prop-drilling
// Starts from storage so re-running this module (dev hot reload) doesn't forget the login
let _authToken = storedToken()
function storedToken() {
  try { return localStorage.getItem('wam_token') } catch { return null }
}
export function setAuthToken(token) { _authToken = token }
export function clearAuthToken() { _authToken = null }
export function authHeaders() {
  return _authToken ? { Authorization: `Bearer ${_authToken}` } : {}
}

// localStorage so the login survives new tabs and browser restarts
// (the server still expires sessions after 30 days)
function clearStoredSession() {
  localStorage.removeItem('wam_token')
  localStorage.removeItem('wam_user')
}

// URL for an uploaded file. <img> can't send headers, so the token goes in the query string
export function mediaUrl(path) {
  return `${API_URL}${path}?token=${encodeURIComponent(_authToken || '')}`
}

// Download an authenticated endpoint as a file — plain <a href> links can't send the token
export async function downloadFile(path, filename) {
  const res = await fetch(`${API_URL}${path}`, { headers: authHeaders() })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error || `HTTP ${res.status}`)
  }
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const SSEContext = createContext(null)
export function useSSE() { return useContext(SSEContext) }

export async function api(path, options = {}) {
  const sentToken = _authToken
  const res = await fetch(`${API_URL}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
      ...(options.headers || {}),
    },
    ...options,
  })
  // A wrong current password is also a 401, but must not log the user out
  if (res.status === 401 && path !== '/api/auth/change-password') {
    // Only drop the login the server actually rejected; another tab may have signed in since
    if (storedToken() === sentToken) {
      clearAuthToken()
      clearStoredSession()
    }
    window.location.reload()
    throw new Error('Session expired')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
  return data
}

// Splash shown during the initial activation + auth check
function Splash() {
  return (
    <div className="flex items-center justify-center h-screen bg-slate-950">
      <div className="flex flex-col items-center gap-4">
        <div className="w-14 h-14 bg-[#25D366] rounded-2xl flex items-center justify-center shadow-lg">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
          </svg>
        </div>
        <div className="spinner" />
      </div>
    </div>
  )
}

export default function App() {
  const [checking, setChecking]         = useState(true)
  const [activated, setActivated]       = useState(false)
  const [machineId, setMachineId]       = useState('')
  const [authenticated, setAuthenticated] = useState(false)
  const [currentUser, setCurrentUser]   = useState(null)
  const [appName, setAppName]           = useState('WAMarketer Pro')
  const [notifications, setNotifications] = useState([])
  const [sseStatus, setSseStatus]       = useState('connecting')
  const [sseListeners, setSseListeners] = useState({})

  // Single boot-up check: activation status → auth token
  useEffect(() => {
    let stopped = false, retry
    async function boot() {
      try {
        const r = await fetch(`${API_URL}/api/activate/status`)
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const data = await r.json()
        if (stopped) return
        setMachineId(data.machineId || '')
        if (data.activated) {
          setActivated(true)
          const token = storedToken()
          if (token) {
            setAuthToken(token)
            try { setCurrentUser(JSON.parse(localStorage.getItem('wam_user') || 'null')) } catch {}
            setAuthenticated(true)
          }
        }
        setChecking(false)
      } catch {
        // Server is starting or restarting: keep waiting instead of showing the activation screen
        if (!stopped) retry = setTimeout(boot, 2000)
      }
    }
    boot()
    return () => { stopped = true; clearTimeout(retry) }
  }, [])

  function handleActivated() {
    setActivated(true)
  }

  function handleLogin(token, user) {
    localStorage.setItem('wam_token', token)
    if (user) localStorage.setItem('wam_user', JSON.stringify(user))
    setAuthToken(token)
    setCurrentUser(user || null)
    setAuthenticated(true)
    fetch(`${API_URL}/api/settings`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((s) => { if (s.app_name) setAppName(s.app_name) })
      .catch(() => {})
  }

  function handleLogout() {
    fetch(`${API_URL}/api/auth`, { method: 'DELETE', headers: authHeaders() }).catch(() => {})
    clearAuthToken()
    clearStoredSession()
    setAuthenticated(false)
    setCurrentUser(null)
  }

  const dispatch = useCallback((type, data) => {
    setSseListeners((prev) => {
      const listeners = prev[type] || []
      listeners.forEach((fn) => fn(data))
      return prev
    })
  }, [])

  // Stable reference — consumers won't re-run their useEffects on re-renders
  const subscribe = useCallback((type, fn) => {
    setSseListeners((prev) => ({ ...prev, [type]: [...(prev[type] || []), fn] }))
    return () => setSseListeners((prev) => ({ ...prev, [type]: (prev[type] || []).filter((f) => f !== fn) }))
  }, [])

  // Load app name once authenticated
  useEffect(() => {
    if (!authenticated) return
    api('/api/auth/me').then((me) => setCurrentUser({ ...me, id: me.userId })).catch(() => {})
    api('/api/settings').then((s) => { if (s.app_name) setAppName(s.app_name) }).catch(() => {})
  }, [authenticated])

  // Global Escape key — close topmost modal-backdrop
  useEffect(() => {
    function onEsc(e) {
      if (e.key !== 'Escape') return
      const backdrop = document.querySelector('.modal-backdrop')
      if (backdrop) backdrop.click()
    }
    document.addEventListener('keydown', onEsc)
    return () => document.removeEventListener('keydown', onEsc)
  }, [])

  // SSE connection — only while authenticated
  useEffect(() => {
    if (!authenticated) return
    let es, reconnectTimer

    function connect() {
      // EventSource cannot send headers, so the token goes in the query string
      es = new EventSource(`${API_URL}/api/sse?token=${encodeURIComponent(_authToken || '')}`)
      es.onopen = () => setSseStatus('connected')
      es.onerror = () => {
        setSseStatus('error')
        es.close()
        reconnectTimer = setTimeout(connect, 5000)
      }
      es.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data)
          if (!data.type) return
          if (data.type === 'send_complete') {
            setNotifications((prev) => [{
              id: Date.now(),
              kind: 'sent',
              text: 'Bulk send complete',
              sub: `${data.sent} sent · ${data.failed} failed`,
              time: new Date().toLocaleTimeString(),
              route: '/send',
            }, ...prev].slice(0, 30))
          }
          if (data.type === 'campaign_status' && data.status === 'completed') {
            setNotifications((prev) => [{
              id: Date.now(),
              kind: 'campaign',
              text: 'Campaign completed',
              sub: `Campaign #${data.campaignId} finished successfully`,
              time: new Date().toLocaleTimeString(),
              route: '/campaigns',
            }, ...prev].slice(0, 30))
          }
          dispatch(data.type, data)
        } catch {}
      }
    }

    connect()
    return () => { clearTimeout(reconnectTimer); es?.close() }
  }, [authenticated, dispatch])

  // ── Render order: Splash → Activation → Login → App ──────────────────────
  if (checking)      return <Splash />
  if (!activated)    return <ActivationScreen onActivated={handleActivated} machineId={machineId} />
  if (!authenticated) return <LoginScreen onLogin={handleLogin} />

  return (
    <SSEContext.Provider value={{ subscribe, status: sseStatus }}>
      <Router>
        <div className="flex h-screen bg-slate-100 overflow-hidden">
          <Sidebar appName={appName} currentUser={currentUser} />
          <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
            <Topbar notifications={notifications} sseStatus={sseStatus} onLogout={handleLogout} currentUser={currentUser} />
            <main className="flex-1 overflow-y-auto p-6">
              <ErrorBoundary>
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/devices" element={<Devices />} />
                <Route path="/send" element={<SendMessage />} />
                <Route path="/contacts" element={<Contacts />} />
                <Route path="/templates" element={<Templates />} />
                <Route path="/campaigns" element={<Campaigns />} />
                <Route path="/autoreply" element={<AutoReply />} />
                <Route path="/welcome" element={<WelcomeMessage />} />
                <Route path="/scheduler" element={<Scheduler />} />
                <Route path="/filter" element={<NumberFilter />} />
                <Route path="/unsubscribers" element={<Unsubscribers />} />
                <Route path="/media" element={<MediaLibrary />} />
                <Route path="/reports" element={<Reports />} />
                <Route path="/received" element={<ReceivedMessages />} />
                <Route path="/settings" element={<Settings onLogout={handleLogout} onAppNameChange={setAppName} currentUser={currentUser} />} />
                <Route path="/clients" element={<Clients />} />
                <Route path="/api-setup" element={META_API ? <ApiSetup /> : <Navigate to="/" replace />} />
                <Route path="/template-manager" element={META_API ? <TemplateManager /> : <Navigate to="/" replace />} />
                <Route path="/analytics" element={META_API ? <Analytics /> : <Navigate to="/" replace />} />
              </Routes>
              </ErrorBoundary>
            </main>
          </div>
        </div>
      </Router>
    </SSEContext.Provider>
  )
}
