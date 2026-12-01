import React, { useState } from 'react'
import { API_URL } from '../App'
import { Zap, KeyRound, Mail, Copy, CheckCheck, AlertCircle, CheckCircle2, Loader2, ChevronRight } from 'lucide-react'

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false)
  function handleCopy() {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }
  return (
    <button
      onClick={handleCopy}
      className="flex items-center gap-1 text-xs text-slate-400 hover:text-[#25D366] transition-colors"
      title="Copy Machine ID"
    >
      {copied ? <CheckCheck size={13} className="text-[#25D366]" /> : <Copy size={13} />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

export default function ActivationScreen({ onActivated, machineId }) {
  const [tab, setTab] = useState('key') // 'key' | 'otp'

  // License key tab state
  const [licenseKey, setLicenseKey] = useState('')
  const [keyLoading, setKeyLoading] = useState(false)
  const [keyError, setKeyError] = useState('')

  // OTP tab state
  const [otpStep, setOtpStep] = useState('form') // 'form' | 'sent' | 'verify'
  const [name, setName] = useState('')
  const [contact, setContact] = useState('')
  const [otp, setOtp] = useState('')
  const [otpLoading, setOtpLoading] = useState(false)
  const [otpError, setOtpError] = useState('')

  async function handleActivateKey(e) {
    e.preventDefault()
    if (!licenseKey.trim()) return
    setKeyLoading(true)
    setKeyError('')
    try {
      const res = await fetch(`${API_URL}/api/activate/key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: licenseKey.trim() }),
      })
      const data = await res.json()
      if (!res.ok) { setKeyError(data.error || 'Activation failed'); return }
      onActivated()
    } catch {
      setKeyError('Connection error. Make sure the backend is running.')
    } finally {
      setKeyLoading(false)
    }
  }

  async function handleRequestOTP(e) {
    e.preventDefault()
    if (!name.trim()) return
    setOtpLoading(true)
    setOtpError('')
    try {
      const res = await fetch(`${API_URL}/api/activate/otp/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), contact: contact.trim() }),
      })
      const data = await res.json()
      if (!res.ok) { setOtpError(data.error || 'Request failed'); return }
      setOtpStep('sent')
    } catch {
      setOtpError('Connection error. Make sure the backend is running.')
    } finally {
      setOtpLoading(false)
    }
  }

  async function handleVerifyOTP(e) {
    e.preventDefault()
    if (!otp.trim()) return
    setOtpLoading(true)
    setOtpError('')
    try {
      const res = await fetch(`${API_URL}/api/activate/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp: otp.trim() }),
      })
      const data = await res.json()
      if (!res.ok) { setOtpError(data.error || 'Invalid code'); return }
      onActivated()
    } catch {
      setOtpError('Connection error.')
    } finally {
      setOtpLoading(false)
    }
  }

  return (
    <div className="flex items-center justify-center min-h-screen bg-slate-950 p-4">
      <div className="w-full max-w-md">
        {/* Card */}
        <div className="bg-white rounded-3xl shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="bg-slate-950 px-8 pt-8 pb-6 text-center">
            <div className="w-16 h-16 bg-[#25D366] rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg shadow-[#25D366]/30">
              <Zap size={32} className="text-white" />
            </div>
            <h1 className="text-2xl font-extrabold text-white tracking-tight">WAMarketer Pro</h1>
            <p className="text-slate-400 text-sm mt-1.5">Activate your copy to get started</p>
          </div>

          {/* Machine ID */}
          <div className="px-8 py-4 bg-slate-50 border-b border-slate-100">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Your Machine ID</p>
                <p className="font-mono text-sm font-bold text-slate-700 mt-0.5">{machineId}</p>
              </div>
              <CopyButton text={machineId} />
            </div>
            <p className="text-xs text-slate-400 mt-2">
              Share this ID with the developer to obtain your license key.
            </p>
          </div>

          <div className="px-8 py-6">
            {/* Tab switcher */}
            <div className="flex bg-slate-100 rounded-xl p-1 mb-6">
              <button
                onClick={() => setTab('key')}
                className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold transition-all ${
                  tab === 'key' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <KeyRound size={15} />License Key
              </button>
              <button
                onClick={() => setTab('otp')}
                className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold transition-all ${
                  tab === 'otp' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Mail size={15} />Request via OTP
              </button>
            </div>

            {/* ── License Key tab ── */}
            {tab === 'key' && (
              <form onSubmit={handleActivateKey} className="space-y-4">
                <div>
                  <label className="label">License Key</label>
                  <input
                    className="input font-mono tracking-widest text-center uppercase"
                    placeholder="WAM-XXXX-XXXX-XXXX-XXXX"
                    value={licenseKey}
                    onChange={(e) => { setLicenseKey(e.target.value); setKeyError('') }}
                    autoFocus
                    spellCheck={false}
                  />
                </div>
                {keyError && (
                  <div className="flex items-center gap-2 text-red-600 bg-red-50 rounded-xl px-3 py-2.5 text-sm border border-red-100">
                    <AlertCircle size={15} className="flex-shrink-0" />
                    {keyError}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={keyLoading || !licenseKey.trim()}
                  className="btn-primary w-full py-3"
                >
                  {keyLoading
                    ? <><Loader2 size={15} className="animate-spin" />Verifying…</>
                    : <><KeyRound size={15} />Activate with Key</>}
                </button>
              </form>
            )}

            {/* ── OTP tab ── */}
            {tab === 'otp' && (
              <>
                {otpStep === 'form' && (
                  <form onSubmit={handleRequestOTP} className="space-y-4">
                    <p className="text-sm text-slate-500 bg-blue-50 rounded-xl px-4 py-3 border border-blue-100">
                      Enter your details. Our team will receive a notification and send you an activation code.
                    </p>
                    <div>
                      <label className="label">Full Name *</label>
                      <input
                        className="input"
                        placeholder="Your full name"
                        value={name}
                        onChange={(e) => { setName(e.target.value); setOtpError('') }}
                        required
                      />
                    </div>
                    <div>
                      <label className="label">Phone / Email (optional)</label>
                      <input
                        className="input"
                        placeholder="For our team to contact you"
                        value={contact}
                        onChange={(e) => setContact(e.target.value)}
                      />
                    </div>
                    {otpError && (
                      <div className="flex items-center gap-2 text-red-600 bg-red-50 rounded-xl px-3 py-2.5 text-sm border border-red-100">
                        <AlertCircle size={15} className="flex-shrink-0" />
                        {otpError}
                      </div>
                    )}
                    <button
                      type="submit"
                      disabled={otpLoading || !name.trim()}
                      className="btn-primary w-full py-3"
                    >
                      {otpLoading
                        ? <><Loader2 size={15} className="animate-spin" />Sending request…</>
                        : <><Mail size={15} />Send Activation Request</>}
                    </button>
                  </form>
                )}

                {otpStep === 'sent' && (
                  <div className="space-y-4">
                    <div className="flex flex-col items-center gap-3 py-4">
                      <div className="w-14 h-14 bg-emerald-100 rounded-2xl flex items-center justify-center">
                        <CheckCircle2 size={28} className="text-emerald-600" />
                      </div>
                      <div className="text-center">
                        <p className="font-bold text-slate-800">Request Sent!</p>
                        <p className="text-sm text-slate-500 mt-1">
                          Our team has been notified. Once approved, you will receive a 6-digit code. Enter it below.
                        </p>
                      </div>
                    </div>

                    <form onSubmit={handleVerifyOTP} className="space-y-4">
                      <div>
                        <label className="label">Activation Code</label>
                        <input
                          className="input font-mono text-2xl tracking-[0.5em] text-center"
                          placeholder="· · · · · ·"
                          maxLength={6}
                          value={otp}
                          onChange={(e) => { setOtp(e.target.value.replace(/\D/g, '')); setOtpError('') }}
                          autoFocus
                        />
                      </div>
                      {otpError && (
                        <div className="flex items-center gap-2 text-red-600 bg-red-50 rounded-xl px-3 py-2.5 text-sm border border-red-100">
                          <AlertCircle size={15} className="flex-shrink-0" />
                          {otpError}
                        </div>
                      )}
                      <button
                        type="submit"
                        disabled={otpLoading || otp.length !== 6}
                        className="btn-primary w-full py-3"
                      >
                        {otpLoading
                          ? <><Loader2 size={15} className="animate-spin" />Verifying…</>
                          : <><ChevronRight size={15} />Verify & Activate</>}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setOtpStep('form'); setOtp(''); setOtpError('') }}
                        className="w-full text-sm text-slate-400 hover:text-slate-600 transition-colors py-1"
                      >
                        ← Send request again
                      </button>
                    </form>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <p className="text-center text-slate-600 text-xs mt-5">
          WAMarketer Pro · Contact support if you need help activating
        </p>
      </div>
    </div>
  )
}
