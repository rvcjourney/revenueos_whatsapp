import React, { useState, useEffect } from 'react'
import { CheckCircle2, XCircle, Loader2, Copy, CheckCheck, ExternalLink, Save, Wifi, WifiOff, Phone, Building2, Shield, Key } from 'lucide-react'
import { api, API_URL } from '../App'

function CopyBtn({ text }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      onClick={() => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000) }}
      className="flex items-center gap-1 text-xs text-slate-400 hover:text-[#25D366] transition-colors"
    >
      {copied ? <CheckCheck size={12} className="text-[#25D366]" /> : <Copy size={12} />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

const STEPS = [
  { n: 1, text: 'Go to developers.facebook.com → Create App → Business type' },
  { n: 2, text: 'Add WhatsApp product to your app' },
  { n: 3, text: 'Go to WhatsApp → API Setup → copy Phone Number ID & Access Token' },
  { n: 4, text: 'Go to WhatsApp → Configuration → set Webhook URL & Verify Token' },
  { n: 5, text: 'Paste your credentials below and click Test Connection' },
]

export default function ApiSetup() {
  const [creds, setCreds]       = useState({ access_token: '', phone_number_id: '', waba_id: '', webhook_token: 'wamarketer_webhook_secret_2026' })
  const [saved, setSaved]       = useState(null)  // { business_name, phone_number, ... }
  const [testing, setTesting]   = useState(false)
  const [saving, setSaving]     = useState(false)
  const [testResult, setTestResult] = useState(null)  // { ok, data/error }
  const [loading, setLoading]   = useState(true)

  useEffect(() => {
    api('/api/meta/credentials').then((d) => {
      if (d.phone_number_id) {
        setSaved(d)
        setCreds((c) => ({
          ...c,
          phone_number_id: d.phone_number_id || '',
          waba_id:         d.waba_id         || '',
          webhook_token:   d.webhook_token   || 'wamarketer_webhook_secret_2026',
        }))
      }
    }).catch(() => {}).finally(() => setLoading(false))
  }, [])

  async function handleSave(e) {
    e.preventDefault()
    setSaving(true)
    try {
      await api('/api/meta/credentials', { method: 'POST', body: JSON.stringify(creds) })
      setSaved({ ...creds })
      setTestResult(null)
    } catch (e) { alert('Save failed: ' + e.message) }
    finally { setSaving(false) }
  }

  async function handleTest() {
    setTesting(true)
    setTestResult(null)
    try {
      const d = await api('/api/meta/test', { method: 'POST', body: '{}' })
      setTestResult({ ok: true, data: d.data })
      setSaved((p) => ({ ...p, business_name: d.data?.verified_name, phone_number: d.data?.display_phone_number }))
    } catch (e) { setTestResult({ ok: false, error: e.message }) }
    finally { setTesting(false) }
  }

  const webhookUrl = `${API_URL || window.location.origin}/webhook`

  if (loading) return <div className="flex justify-center py-20"><div className="spinner" /></div>

  return (
    <div className="space-y-6 fade-in max-w-2xl">
      <div>
        <h1 className="page-title">WhatsApp API Setup</h1>
        <p className="page-subtitle">Connect Meta WhatsApp Business Cloud API</p>
      </div>

      {/* Connection Status */}
      <div className={`card p-4 flex items-center gap-4 ${saved?.phone_number_id ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${saved?.phone_number_id ? 'bg-emerald-100' : 'bg-amber-100'}`}>
          {saved?.phone_number_id ? <Wifi size={18} className="text-emerald-600" /> : <WifiOff size={18} className="text-amber-600" />}
        </div>
        <div className="flex-1">
          {saved?.phone_number_id ? (
            <>
              <p className="font-bold text-emerald-800 text-sm">API Configured</p>
              <p className="text-xs text-emerald-600">
                {saved.business_name && <span className="font-semibold">{saved.business_name}</span>}
                {saved.phone_number && <span className="ml-2 text-emerald-500">{saved.phone_number}</span>}
                {!saved.business_name && <span>Phone ID: {saved.phone_number_id}</span>}
              </p>
            </>
          ) : (
            <>
              <p className="font-bold text-amber-800 text-sm">Not Configured</p>
              <p className="text-xs text-amber-600">Enter your Meta credentials below to start sending</p>
            </>
          )}
        </div>
        {saved?.phone_number_id && (
          <button onClick={handleTest} disabled={testing} className="btn-secondary text-xs flex-shrink-0">
            {testing ? <><Loader2 size={12} className="animate-spin" />Testing…</> : 'Test Connection'}
          </button>
        )}
      </div>

      {/* Test Result */}
      {testResult && (
        <div className={`card p-4 flex items-start gap-3 ${testResult.ok ? 'border-emerald-200 bg-emerald-50' : 'border-red-200 bg-red-50'}`}>
          {testResult.ok
            ? <CheckCircle2 size={18} className="text-emerald-600 flex-shrink-0 mt-0.5" />
            : <XCircle size={18} className="text-red-500 flex-shrink-0 mt-0.5" />}
          <div>
            {testResult.ok ? (
              <>
                <p className="font-bold text-emerald-800 text-sm">Connection Successful!</p>
                <div className="mt-2 space-y-1 text-xs text-emerald-700">
                  {testResult.data?.verified_name && <p>Business: <strong>{testResult.data.verified_name}</strong></p>}
                  {testResult.data?.display_phone_number && <p>Phone: <strong>{testResult.data.display_phone_number}</strong></p>}
                  {testResult.data?.quality_rating && <p>Quality: <strong>{testResult.data.quality_rating}</strong></p>}
                </div>
              </>
            ) : (
              <>
                <p className="font-bold text-red-700 text-sm">Connection Failed</p>
                <p className="text-xs text-red-600 mt-1">{testResult.error}</p>
              </>
            )}
          </div>
        </div>
      )}

      {/* Setup Steps */}
      <div className="card p-5">
        <h3 className="section-title mb-4"><ExternalLink size={15} className="text-[#25D366]" />Setup Steps</h3>
        <div className="space-y-3">
          {STEPS.map((s) => (
            <div key={s.n} className="flex items-start gap-3">
              <div className="w-6 h-6 bg-[#25D366]/10 border border-[#25D366]/20 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-[10px] font-black text-[#25D366]">{s.n}</span>
              </div>
              <p className="text-sm text-slate-600">{s.text}</p>
            </div>
          ))}
        </div>
        <a
          href="https://developers.facebook.com/docs/whatsapp/cloud-api/get-started"
          target="_blank" rel="noreferrer"
          className="btn-secondary mt-4 w-fit text-xs"
        >
          <ExternalLink size={12} />Open Meta Developer Docs
        </a>
      </div>

      {/* Credentials Form */}
      <form onSubmit={handleSave} className="card p-6 space-y-5">
        <h3 className="section-title"><Key size={15} className="text-[#25D366]" />API Credentials</h3>

        <div>
          <label className="label">Access Token <span className="text-red-400">*</span></label>
          <input
            type="password"
            className="input font-mono text-xs"
            placeholder="EAAxxxxxxxxxxxxxxxx…"
            value={creds.access_token}
            onChange={(e) => setCreds((c) => ({ ...c, access_token: e.target.value }))}
            required
          />
          <p className="text-xs text-slate-400 mt-1">From Meta App → WhatsApp → API Setup → Temporary or Permanent Access Token</p>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="label">Phone Number ID <span className="text-red-400">*</span></label>
            <input
              className="input font-mono"
              placeholder="1234567890123456"
              value={creds.phone_number_id}
              onChange={(e) => setCreds((c) => ({ ...c, phone_number_id: e.target.value }))}
              required
            />
          </div>
          <div>
            <label className="label">WABA ID <span className="text-red-400">*</span></label>
            <input
              className="input font-mono"
              placeholder="WhatsApp Business Account ID"
              value={creds.waba_id}
              onChange={(e) => setCreds((c) => ({ ...c, waba_id: e.target.value }))}
              required
            />
          </div>
        </div>

        <div>
          <label className="label">Webhook Verify Token</label>
          <input
            className="input font-mono"
            value={creds.webhook_token}
            onChange={(e) => setCreds((c) => ({ ...c, webhook_token: e.target.value }))}
          />
          <p className="text-xs text-slate-400 mt-1">Use this same token in Meta → WhatsApp → Configuration → Webhook</p>
        </div>

        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? <><Loader2 size={14} className="animate-spin" />Saving…</> : <><Save size={14} />Save Credentials</>}
        </button>
      </form>

      {/* Webhook URL */}
      <div className="card p-5 space-y-3">
        <h3 className="section-title"><Shield size={15} className="text-[#25D366]" />Webhook Configuration</h3>
        <p className="text-sm text-slate-500">
          Paste this URL in Meta → App Dashboard → WhatsApp → Configuration → Webhook URL:
        </p>
        <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
          <code className="flex-1 text-xs font-mono text-slate-700 break-all">{webhookUrl}</code>
          <CopyBtn text={webhookUrl} />
        </div>
        <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
          <div className="flex-1">
            <p className="text-xs text-slate-400 mb-0.5">Verify Token</p>
            <code className="text-xs font-mono text-slate-700">{creds.webhook_token}</code>
          </div>
          <CopyBtn text={creds.webhook_token} />
        </div>
        <div className="alert-warn text-xs">
          <Shield size={13} className="flex-shrink-0 mt-0.5" />
          Meta must be able to reach this URL over public HTTPS. While running locally, expose it with a tunnel (e.g. ngrok) and use the tunnel URL + /webhook. Click Test Connection after saving: incoming messages arrive only once it succeeds.
        </div>
      </div>
    </div>
  )
}
