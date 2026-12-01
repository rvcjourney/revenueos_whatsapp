import React, { useState, useEffect, useRef } from 'react'
import { API_URL } from '../App'
import { Zap, Lock, Eye, EyeOff, AlertCircle, CheckCircle2, MessageSquare, Users, BarChart2, Mail } from 'lucide-react'

const FEATURES = [
  { icon: MessageSquare, text: 'Bulk messaging campaigns' },
  { icon: Users,         text: 'Contact management' },
  { icon: BarChart2,     text: 'Analytics & reports' },
]

export default function LoginScreen({ onLogin }) {
  const [appName, setAppName]   = useState('WAMarketer Pro')
  const [email, setEmail]       = useState('')
  const [password, setPassword] = useState('')
  const [error, setError]       = useState('')
  const [loading, setLoading]   = useState(false)
  const [showPw, setShowPw]     = useState(false)
  const [mode, setMode]         = useState('login') // 'login' | 'signup'
  const [signupEnabled, setSignupEnabled] = useState(false)
  const isSignup = mode === 'signup'
  const emailRef    = useRef(null)
  const passwordRef = useRef(null)

  useEffect(() => {
    fetch(`${API_URL}/api/app-name`)
      .then((r) => r.json())
      .then((d) => { if (d.name) setAppName(d.name) })
      .catch(() => {})

    fetch(`${API_URL}/api/auth/status`)
      .then((r) => r.json())
      .then((d) => {
        setSignupEnabled(!!d.signupEnabled)
        if (d.needsSetup) setMode('signup') // nobody has an account yet
      })
      .catch(() => {})

    // Focus the email field — use window.focus() first so Electron
    // regains keyboard capture after any dialog that may have stolen it
    const t = setTimeout(() => {
      try { window.focus() } catch {}
      emailRef.current?.focus()
    }, 150)
    return () => clearTimeout(t)
  }, [])

  function switchMode(next) {
    setMode(next)
    setError('')
    setPassword('')
  }

  async function handleSignup(e) {
    e.preventDefault()
    if (password.length < 8) { setError('Password must be at least 8 characters'); return }
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'Signup failed'); return }
      onLogin(data.token, data.user)
    } catch {
      setError('Cannot connect to the server. Make sure the app is running.')
    } finally {
      setLoading(false)
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!email || !password) return
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Invalid email or password')
        setPassword('')
        return
      }
      onLogin(data.token, data.user)
    } catch {
      setError('Cannot connect to the server. Make sure the app is running.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex h-screen overflow-hidden">
      {/* ── Left: Branding panel ─────────────────────────────────────────── */}
      <div className="flex-1 bg-slate-950 flex flex-col items-center justify-center p-12 relative overflow-hidden">
        <div className="absolute -top-24 -left-24 w-[480px] h-[480px] bg-[#25D366]/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-0 right-0 w-72 h-72 bg-emerald-400/5 rounded-full blur-3xl pointer-events-none translate-x-1/3 translate-y-1/3" />

        <div className="relative z-10 w-full max-w-sm">
          {/* Icon + title inline so they never crowd each other */}
          <div className="flex items-center gap-4 mb-6">
            <div className="w-14 h-14 bg-[#25D366] rounded-2xl flex items-center justify-center flex-shrink-0 shadow-2xl shadow-[#25D366]/40">
              <Zap size={28} className="text-white" fill="white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl font-black text-white tracking-tight leading-tight">WAMarketer Pro</h1>
            </div>
          </div>
          <p className="text-slate-400 text-sm leading-relaxed mb-10">
            Professional WhatsApp marketing &amp; automation, all stored locally on your device.
          </p>
          <div className="flex flex-col gap-3">
            {FEATURES.map(({ icon: Icon, text }) => (
              <div key={text} className="flex items-center gap-3">
                <div className="w-8 h-8 bg-[#25D366]/10 border border-[#25D366]/20 rounded-lg flex items-center justify-center flex-shrink-0">
                  <Icon size={14} className="text-[#25D366]" />
                </div>
                <span className="text-slate-400 text-sm">{text}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="absolute bottom-6 left-0 right-0 flex justify-center">
          <div className="flex items-center gap-1.5 text-slate-600 text-xs">
            <CheckCircle2 size={11} />
            All data stored locally &middot; Privacy first
          </div>
        </div>
      </div>

      {/* ── Right: Login form ─────────────────────────────────────────────── */}
      <div className="w-[420px] bg-white flex flex-col items-center justify-center px-10 py-12 relative">
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-[#25D366] via-emerald-400 to-[#25D366]" />

        <div className="w-full max-w-[320px]">
          <div className="mb-8">
            <h2 className="text-2xl font-black text-slate-900 mb-1 tracking-tight">{isSignup ? 'Create account' : 'Welcome back'}</h2>
            <p className="text-slate-400 text-sm flex items-center gap-1.5">
              <Lock size={12} className="text-slate-300" />
              {isSignup ? 'Sign up with your email' : 'Sign in to your account'}
            </p>
          </div>

          <form onSubmit={isSignup ? handleSignup : handleSubmit} className="space-y-4">
            {/* Email */}
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wider">Email</label>
              <div className="relative">
                <Mail size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none z-10" />
                <input
                  ref={emailRef}
                  type="email"
                  className="input"
                  style={{ paddingLeft: '2.5rem' }}
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setError('') }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); passwordRef.current?.focus() } }}
                  autoComplete="email"
                  disabled={loading}
                />
              </div>
            </div>

            {/* Password */}
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wider">Password</label>
              <div className="relative">
                <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none z-10" />
                <input
                  ref={passwordRef}
                  type={showPw ? 'text' : 'password'}
                  className="input"
                  style={{ paddingLeft: '2.5rem', paddingRight: '2.5rem' }}
                  placeholder={isSignup ? 'At least 8 characters' : 'Enter your password'}
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setError('') }}
                  autoComplete={isSignup ? 'new-password' : 'current-password'}
                  disabled={loading}
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                  tabIndex={-1}
                >
                  {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            {error && (
              <div className="flex items-center gap-2 text-red-600 bg-red-50 rounded-xl px-3 py-2.5 text-sm border border-red-100">
                <AlertCircle size={15} className="flex-shrink-0" />
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading || !email || !password}
              className="btn-primary w-full py-3 text-base mt-2"
            >
              {loading
                ? <><span className="spinner-sm" />{isSignup ? 'Creating account…' : 'Signing in…'}</>
                : <><Lock size={15} />{isSignup ? 'Create Account' : 'Sign In'}</>}
            </button>
          </form>

          {signupEnabled && (
            <p className="text-sm text-slate-500 text-center mt-5">
              {isSignup ? 'Already have an account?' : "Don't have an account?"}{' '}
              <button
                type="button"
                onClick={() => switchMode(isSignup ? 'login' : 'signup')}
                className="font-semibold text-[#128C7E] hover:underline"
              >
                {isSignup ? 'Sign in' : 'Sign up'}
              </button>
            </p>
          )}

        </div>

        <p className="absolute bottom-5 text-slate-300 text-xs">{appName} · v1.0.0</p>
      </div>
    </div>
  )
}
