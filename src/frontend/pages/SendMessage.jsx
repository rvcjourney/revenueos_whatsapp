import React, { useState, useEffect } from 'react'
import {
  Send, Upload, Paperclip, X, Users, AlertCircle, CheckCircle,
  XCircle, Wifi, Smartphone, ChevronDown, ChevronUp, Info,
  Square, RefreshCw,
} from 'lucide-react'
import { api, API_URL, authHeaders, useSSE, mediaUrl } from '../App'
import { META_API } from '../features'

const COUNTRY_CODES = [
  { code: '',    label: 'No auto country code' },
  { code: '91',  label: '🇮🇳 India (+91)' },
  { code: '1',   label: '🇺🇸 USA / Canada (+1)' },
  { code: '44',  label: '🇬🇧 UK (+44)' },
  { code: '971', label: '🇦🇪 UAE (+971)' },
  { code: '966', label: '🇸🇦 Saudi Arabia (+966)' },
  { code: '61',  label: '🇦🇺 Australia (+61)' },
  { code: '65',  label: '🇸🇬 Singapore (+65)' },
  { code: '63',  label: '🇵🇭 Philippines (+63)' },
  { code: '880', label: '🇧🇩 Bangladesh (+880)' },
  { code: '92',  label: '🇵🇰 Pakistan (+92)' },
  { code: '94',  label: '🇱🇰 Sri Lanka (+94)' },
  { code: '977', label: '🇳🇵 Nepal (+977)' },
  { code: '49',  label: '🇩🇪 Germany (+49)' },
  { code: '27',  label: '🇿🇦 South Africa (+27)' },
  { code: '234', label: '🇳🇬 Nigeria (+234)' },
  { code: '254', label: '🇰🇪 Kenya (+254)' },
]

const MESSAGE_TYPES = ['MARKETING', 'UTILITY', 'AUTHENTICATION', 'SERVICE']

function applyCountryCode(phone, code) {
  if (!code) return phone
  // Only skip prepending if the number is longer than a local number AND already starts with the code.
  // Prevents 10-digit local numbers starting with the same digits as the code (e.g. "9187654321" with code "91")
  // from being sent without the country prefix.
  if (phone.startsWith(code) && phone.length > 10) return phone
  return code + phone
}

function extractVarCount(text) {
  if (!text) return 0
  const m = text.match(/\{\{\d+\}\}/g) || []
  return new Set(m).size
}

function extractVarNumbers(text) {
  if (!text) return []
  const m = text.match(/\{\{(\d+)\}\}/g) || []
  return [...new Set(m.map((v) => parseInt(v.replace(/\D/g, ''))))].sort((a, b) => a - b)
}

// ─── Recipients panel (shared between modes) ──────────────────────────────────
function Recipients({ contacts, groups, countryCode, setCountryCode, targetMode, setTargetMode, manualNumbers, setManualNumbers, selectedGroup, setSelectedGroup, phoneCount, getPhoneNumbers }) {
  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap">
        {[['manual', 'Manual Numbers'], ['group', 'By Group'], ['all', 'All Contacts']].map(([m, label]) => (
          <button key={m} onClick={() => setTargetMode(m)} className={`seg-btn ${targetMode === m ? 'seg-btn-active' : 'seg-btn-idle'}`}>
            {label}
          </button>
        ))}
      </div>

      {targetMode === 'manual' && (
        <div className="space-y-3">
          <div>
            <label className="label">Country Code</label>
            <div className="flex gap-2">
              <select className="input flex-1" value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
                {COUNTRY_CODES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
              </select>
              <input className="input w-28 font-mono" placeholder="Custom…" value={countryCode}
                onChange={(e) => setCountryCode(e.target.value.replace(/\D/g, ''))} />
            </div>
            {countryCode && <p className="text-xs text-emerald-600 mt-1">+{countryCode} will be added to numbers without it.</p>}
          </div>
          <div>
            <label className="label">Phone Numbers (one per line, or comma-separated)</label>
            <textarea className="input resize-none font-mono text-xs" rows={5} value={manualNumbers}
              onChange={(e) => setManualNumbers(e.target.value)} placeholder={"9876543210\n9876543211\n9876543212"} />
          </div>
          {getPhoneNumbers().some((n) => n.length < 10) && (
            <div className="alert-warn"><AlertCircle size={14} className="flex-shrink-0" /><span>Some numbers have fewer than 10 digits.</span></div>
          )}
        </div>
      )}

      {targetMode === 'group' && (
        <div>
          <label className="label">Contact Group</label>
          <select className="input" value={selectedGroup} onChange={(e) => setSelectedGroup(e.target.value)}>
            <option value="">Select group…</option>
            {groups.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </div>
      )}

      {targetMode === 'all' && (
        <div className="alert-info">
          <Users size={16} className="flex-shrink-0" />
          Will send to all subscribed contacts ({contacts.filter((c) => c.is_subscribed).length} contacts)
        </div>
      )}

      {phoneCount > 0 && (
        <div className="bg-slate-50 rounded-xl px-4 py-3">
          <p className="text-sm font-semibold text-slate-700">{phoneCount} recipients selected</p>
          <p className="text-xs text-slate-400 font-mono mt-0.5">
            {getPhoneNumbers().slice(0, 3).join(', ')}{phoneCount > 3 ? ` … +${phoneCount - 3} more` : ''}
          </p>
        </div>
      )}
    </div>
  )
}

// ─── Meta API mode ─────────────────────────────────────────────────────────────
function MetaSendPanel({ contacts, groups }) {
  const [metaTemplates, setMetaTemplates] = useState([])
  const [selTpl, setSelTpl]               = useState(null)
  const [varValues, setVarValues]         = useState({})
  const [targetMode, setTargetMode]       = useState('manual')
  const [manualNumbers, setManualNumbers] = useState('')
  const [selectedGroup, setSelectedGroup] = useState('')
  const [countryCode, setCountryCode]     = useState('91')
  const [category, setCategory]           = useState('MARKETING')
  const [sending, setSending]             = useState(false)
  const [progress, setProgress]           = useState(null)
  const [previewOpen, setPreviewOpen]     = useState(false)

  useEffect(() => {
    api('/api/meta/templates').then((t) => setMetaTemplates(t.filter((x) => x.meta_template_status === 'APPROVED'))).catch(() => {})
  }, [])

  function getPhoneNumbers() {
    if (targetMode === 'manual') {
      return manualNumbers.split(/[\n,;]/).map((n) => n.trim().replace(/\D/g, '')).filter((n) => n.length >= 7).map((n) => applyCountryCode(n, countryCode))
    }
    if (targetMode === 'group') return contacts.filter((c) => c.group_tag === selectedGroup && c.is_subscribed).map((c) => c.phone_number)
    return contacts.filter((c) => c.is_subscribed).map((c) => c.phone_number)
  }

  const phones    = getPhoneNumbers()
  const phoneCount = phones.length
  const varNums   = selTpl ? extractVarNumbers(selTpl.message_text) : []

  function buildComponents() {
    if (!varNums.length) return []
    return [{
      type: 'body',
      parameters: varNums.map((n) => ({ type: 'text', text: varValues[n] || `{{${n}}}` })),
    }]
  }

  function previewText() {
    if (!selTpl) return ''
    let text = selTpl.message_text
    varNums.forEach((n) => { text = text.replace(new RegExp(`\\{\\{${n}\\}\\}`, 'g'), varValues[n] || `[var ${n}]`) })
    return text
  }

  async function handleSend() {
    if (!selTpl) return alert('Select a template.')
    if (!phoneCount) return alert('No valid phone numbers.')
    if (varNums.some((n) => !varValues[n]?.trim())) return alert('Fill in all template variables.')
    if (!confirm(`Send "${selTpl.meta_template_name || selTpl.name}" to ${phoneCount} contacts?`)) return

    setSending(true)
    setProgress({ total: phoneCount, sent: 0, failed: 0, current: 'Starting…' })
    try {
      await api('/api/meta/bulk-send', {
        method: 'POST',
        body: JSON.stringify({
          recipients: phones,
          templateName: selTpl.meta_template_name || selTpl.name,
          languageCode: selTpl.language_code || 'en',
          components: buildComponents(),
          campaignType: category,
        }),
      })
      setProgress({ total: phoneCount, sent: phoneCount, failed: 0, current: 'Sent via Meta API!' })
    } catch (e) {
      alert('Send failed: ' + e.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* Step 1 — Template */}
      <div className="card p-5 space-y-3">
        <h3 className="font-bold text-slate-700 text-sm flex items-center gap-2">
          <span className="w-6 h-6 rounded-full bg-[#25D366] text-white text-xs font-bold flex items-center justify-center flex-shrink-0">1</span>
          Select Template
        </h3>
        {metaTemplates.length === 0 ? (
          <div className="alert-warn"><AlertCircle size={14} className="flex-shrink-0" />No approved templates. Go to Template Manager → Sync from Meta.</div>
        ) : (
          <select className="input" value={selTpl?.id || ''} onChange={(e) => {
            const t = metaTemplates.find((x) => String(x.id) === e.target.value)
            setSelTpl(t || null)
            setVarValues({})
          }}>
            <option value="">Choose an approved template…</option>
            {metaTemplates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.meta_template_name || t.name} [{t.category}]
              </option>
            ))}
          </select>
        )}

        {selTpl && (
          <div className="space-y-2">
            <button
              onClick={() => setPreviewOpen((o) => !o)}
              className="text-xs text-slate-400 hover:text-[#25D366] flex items-center gap-1"
            >
              {previewOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
              {previewOpen ? 'Hide preview' : 'Show template preview'}
            </button>
            {previewOpen && (
              <div className="bg-[#ECE5DD] rounded-xl p-4 text-sm text-slate-800 whitespace-pre-wrap border border-slate-200">
                {previewText()}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Step 2 — Variables (only when template has variables) */}
      {selTpl && varNums.length > 0 && (
        <div className="card p-5 space-y-3">
          <h3 className="font-bold text-slate-700 text-sm">Template Variables</h3>
          <p className="text-xs text-slate-400">Fill in the values that will replace the placeholders in your message.</p>
          <div className="grid grid-cols-2 gap-3">
            {varNums.map((n) => (
              <div key={n}>
                <label className="label">Variable {`{{${n}}}`}</label>
                <input className="input" placeholder={`Value for {{${n}}}…`} value={varValues[n] || ''}
                  onChange={(e) => setVarValues((v) => ({ ...v, [n]: e.target.value }))} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 3 — Category */}
      <div className={`card p-5 space-y-3 ${!selTpl ? 'opacity-40 pointer-events-none' : ''}`}>
        <h3 className="font-bold text-slate-700 text-sm">Message Type</h3>
        <div className="grid grid-cols-4 gap-2">
          {MESSAGE_TYPES.map((cat) => (
            <button key={cat} onClick={() => setCategory(cat)}
              className={`p-3 rounded-xl border text-left transition-all ${
                category === cat
                  ? 'border-[#25D366] bg-[#25D366]/5 ring-2 ring-[#25D366]/20'
                  : 'border-slate-200 hover:border-slate-300 bg-white'
              }`}
            >
              <p className="text-xs font-bold text-slate-700">{cat}</p>
            </button>
          ))}
        </div>
      </div>

      {/* Step 4 — Recipients */}
      <div className={`card p-5 space-y-4 ${!selTpl ? 'opacity-40 pointer-events-none' : ''}`}>
        <h3 className="font-bold text-slate-700 text-sm">Recipients</h3>
        <Recipients
          contacts={contacts} groups={groups} countryCode={countryCode} setCountryCode={setCountryCode}
          targetMode={targetMode} setTargetMode={setTargetMode} manualNumbers={manualNumbers}
          setManualNumbers={setManualNumbers} selectedGroup={selectedGroup} setSelectedGroup={setSelectedGroup}
          phoneCount={phoneCount} getPhoneNumbers={getPhoneNumbers}
        />
      </div>

      {/* Progress */}
      {progress && (
        <div className="card p-5 space-y-3 fade-in">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-800 text-sm">{sending ? 'Submitting to Meta…' : 'Submitted!'}</span>
            <div className="flex items-center gap-3 text-xs">
              <span className="flex items-center gap-1 text-emerald-600 font-semibold"><CheckCircle size={12} />{progress.sent} sent</span>
              {progress.failed > 0 && <span className="flex items-center gap-1 text-red-500 font-semibold"><XCircle size={12} />{progress.failed} failed</span>}
            </div>
          </div>
          <p className="text-xs text-slate-400">{progress.current}</p>
        </div>
      )}

      <button
        onClick={handleSend}
        disabled={sending || !selTpl || phoneCount === 0}
        className="btn-primary w-full py-3 text-base"
      >
        {sending
          ? <><span className="spinner-sm" />Submitting…</>
          : !selTpl
            ? <><Wifi size={16} />Select a template above to send</>
            : phoneCount === 0
              ? <><Wifi size={16} />Add recipients above to send</>
              : <><Wifi size={16} />Send via Meta API to {phoneCount} Recipients</>}
      </button>
    </div>
  )
}

// ─── Device (Baileys) mode ─────────────────────────────────────────────────────
function DeviceSendPanel({ contacts, groups }) {
  const { subscribe } = useSSE()
  const [devices, setDevices]         = useState([])
  const [templates, setTemplates]     = useState([])
  const [deviceId, setDeviceId]       = useState('')
  const [mode, setMode]               = useState('manual')
  const [messageText, setMessageText] = useState('')
  const [templateId, setTemplateId]   = useState('')
  const [targetMode, setTargetMode]   = useState('manual')
  const [manualNumbers, setManualNumbers] = useState('')
  const [selectedGroup, setSelectedGroup] = useState('')
  const [mediaFile, setMediaFile]     = useState(null)
  const [tplMediaPath, setTplMediaPath] = useState(null)
  const [tplMediaType, setTplMediaType] = useState(null)
  const [tplButtons, setTplButtons]     = useState([])
  const [countryCode, setCountryCode] = useState('91')
  const [pace, setPace]               = useState(null)
  const [sending, setSending]         = useState(false)
  const [progress, setProgress]       = useState(null)
  const [sendId, setSendId]           = useState(null)
  const [errors, setErrors]           = useState([])

  useEffect(() => {
    const unsubProgress = subscribe('send_progress', (data) => {
      setProgress((p) => p ? { ...p, sent: data.sent, failed: data.failed, current: data.phone } : p)
      if (data.status === 'failed') setErrors((prev) => [...prev, { phone: data.phone, error: data.error }].slice(-20))
    })
    const unsubComplete = subscribe('send_complete', (data) => {
      setProgress((p) => p ? { ...p, sent: data.sent, failed: data.failed, current: data.cancelled ? 'Cancelled.' : data.stopReason ? `Stopped: ${data.stopReason}. ${data.remaining} not sent.` : 'Complete!' } : p)
      setSending(false)
      setSendId(null)
    })
    return () => { unsubProgress(); unsubComplete() }
  }, [subscribe])

  useEffect(() => {
    api('/api/settings').then(setPace).catch(() => {})
    Promise.all([api('/api/devices'), api('/api/templates')])
      .then(([d, t]) => {
        setDevices(d.filter((x) => x.currentStatus === 'connected'))
        setTemplates(t)
      }).catch(console.error)
  }, [])

  useEffect(() => {
    if (templateId) {
      const t = templates.find((x) => String(x.id) === templateId)
      if (t) {
        setMessageText(t.message_text)
        setTplMediaPath(t.media_path || null)
        setTplMediaType(t.media_type || null)
        setTplButtons((() => { try { return t.buttons_json ? JSON.parse(t.buttons_json) : [] } catch { return [] } })())
      }
    } else {
      setTplMediaPath(null)
      setTplMediaType(null)
      setTplButtons([])
    }
  }, [templateId, templates])

  function getPhoneNumbers() {
    if (targetMode === 'manual') {
      return manualNumbers.split(/[\n,;]/).map((n) => n.trim().replace(/\D/g, '')).filter((n) => n.length >= 7).map((n) => applyCountryCode(n, countryCode))
    }
    if (targetMode === 'group') return contacts.filter((c) => c.group_tag === selectedGroup && c.is_subscribed).map((c) => c.phone_number)
    return contacts.filter((c) => c.is_subscribed).map((c) => c.phone_number)
  }

  async function handleSend() {
    if (!deviceId) return alert('Please select a device')
    if (!messageText.trim()) return alert('Please enter a message')
    const phones = getPhoneNumbers()
    if (!phones.length) return alert('No valid phone numbers')

    // Confirm before sending again if a previous send already completed
    if (progress && !sending) {
      if (!confirm(`Send again to ${phones.length} recipient${phones.length !== 1 ? 's' : ''}? This will re-send the same message.`)) return
    }

    setSending(true)
    setProgress({ total: phones.length, sent: 0, failed: 0, current: 'Starting…' })
    setSendId(null)
    setErrors([])

    try {
      // Fast path: single recipient + uploaded file + no buttons → direct send (no pre-upload step)
      if (mediaFile && phones.length === 1 && !tplButtons.length) {
        const fd = new FormData()
        fd.append('device_id', deviceId)
        fd.append('phone_number', phones[0])
        fd.append('message_text', messageText)
        fd.append('media', mediaFile)
        const r = await fetch(`${API_URL}/api/messages/send`, { method: 'POST', headers: authHeaders(), body: fd })
        const data = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`)
        setProgress({ total: 1, sent: 1, failed: 0, current: 'Complete!' })
        setSending(false)
      } else {
        // Default to template media; override if user uploaded a file
        let mediaPath = tplMediaPath || null
        let mediaType = tplMediaType || null

        if (mediaFile) {
          const fd = new FormData()
          fd.append('file', mediaFile)
          const up = await fetch(`${API_URL}/api/media/upload`, { method: 'POST', headers: authHeaders(), body: fd })
          const upData = await up.json().catch(() => ({}))
          if (!up.ok) throw new Error(upData.error || 'Media upload failed')
          mediaPath = upData.path
          const mime = mediaFile.type || ''
          mediaType = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'document'
        }

        const result = await api('/api/messages/send-bulk', {
          method: 'POST',
          body: JSON.stringify({
            device_id: parseInt(deviceId),
            phone_numbers: phones,
            message_text: messageText,
            media_path: mediaPath,
            media_type: mediaType,
            buttons: tplButtons.length > 0 ? tplButtons : undefined,
          }),
        })
        setSendId(result.sendId || null)
        setProgress((p) => ({ ...p, current: 'Sending in background…' }))
      }
    } catch (e) {
      alert('Error: ' + e.message)
      setSending(false)
    }
  }

  const phoneCount = getPhoneNumbers().length
  const pct = progress ? Math.round(((progress.sent + progress.failed) / progress.total) * 100) : 0

  return (
    <div className="space-y-5">
      {/* Device */}
      <div className="card p-5 space-y-3">
        <h3 className="font-bold text-slate-700 text-sm flex items-center gap-2">
          <span className="w-6 h-6 rounded-full bg-[#25D366] text-white text-xs font-bold flex items-center justify-center flex-shrink-0">1</span>
          Select Device
        </h3>
        {devices.length === 0 ? (
          <div className="alert-warn"><AlertCircle size={16} className="flex-shrink-0" />No connected devices. Go to Devices to connect one.</div>
        ) : (
          <select className="input" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            <option value="">Select a device…</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.phone_number})</option>)}
          </select>
        )}
      </div>

      {/* Message */}
      <div className="card p-5 space-y-4">
        <h3 className="font-bold text-slate-700 text-sm flex items-center gap-2">
          <span className="w-6 h-6 rounded-full bg-[#25D366] text-white text-xs font-bold flex items-center justify-center flex-shrink-0">2</span>
          Message
        </h3>
        <div className="flex gap-2">
          {['manual', 'template'].map((m) => (
            <button key={m} onClick={() => setMode(m)} className={`seg-btn ${mode === m ? 'seg-btn-active' : 'seg-btn-idle'}`}>
              {m === 'manual' ? 'Type Message' : 'Use Template'}
            </button>
          ))}
        </div>
        {mode === 'template' && (
          <div className="space-y-2">
            <div>
              <label className="label">Select Template</label>
              <select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                <option value="">Choose a template…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}{t.media_path ? ' 🖼' : ''}{t.buttons_json ? ' 🔘' : ''}
                  </option>
                ))}
              </select>
            </div>
            {templateId && (tplMediaPath || tplButtons.length > 0) && (
              <div className="bg-[#E5DDD5] rounded-xl p-3 fade-in">
                <p className="text-[10px] text-slate-500 mb-2 uppercase tracking-wide font-semibold">Template Preview</p>
                <div className="bg-white rounded-lg shadow-sm overflow-hidden">
                  {tplMediaPath && tplMediaType === 'image' && (
                    <img
                      src={mediaUrl(tplMediaPath)}
                      alt="template media"
                      className="w-full h-32 object-cover"
                      onError={(e) => { e.target.style.display = 'none' }}
                    />
                  )}
                  {tplMediaPath && tplMediaType !== 'image' && (
                    <div className="flex items-center gap-2 p-3 bg-slate-50 border-b border-slate-100">
                      <Paperclip size={12} className="text-slate-400" />
                      <span className="text-xs text-slate-500 capitalize">{tplMediaType || 'file'} attachment will be sent</span>
                    </div>
                  )}
                  {tplButtons.length > 0 && (
                    <div className="border-t border-slate-100">
                      {tplButtons.map((b, i) => (
                        <div key={i} className={`flex items-center justify-center py-2 text-xs font-medium text-[#00a884] ${i > 0 ? 'border-t border-slate-100' : ''}`}>
                          {b.text}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {tplButtons.length > 0 && (
                  <p className="text-[10px] text-amber-600 mt-1.5">Buttons may display as numbered text on older WhatsApp versions.</p>
                )}
              </div>
            )}
          </div>
        )}
        <div>
          <label className="label">Message Text</label>
          <textarea className={`input resize-none ${messageText.length > 4000 ? 'border-amber-400 focus:border-amber-500 focus:ring-amber-200' : ''}`} rows={5} value={messageText} onChange={(e) => setMessageText(e.target.value)} placeholder="Type your message…" maxLength={4096} />
          <div className="flex items-center justify-between mt-1.5">
            <p className={`text-xs ${messageText.length > 4000 ? 'text-amber-500 font-semibold' : 'text-slate-400'}`}>
              {messageText.length} / 4096 characters
              {messageText.length > 4000 && ` — ${4096 - messageText.length} remaining`}
            </p>
            {messageText.length >= 4096 && <p className="text-xs text-red-500 font-bold">Limit reached</p>}
          </div>
        </div>
        <div>
          <label className="label">Attach Media (optional)</label>
          {mediaFile ? (
            <div className="flex items-center gap-2 p-3 border border-slate-200 rounded-xl bg-slate-50">
              <Paperclip size={14} className="text-slate-400" />
              <span className="text-sm text-slate-700 flex-1 truncate">{mediaFile.name}</span>
              <button onClick={() => setMediaFile(null)} className="text-slate-400 hover:text-slate-600"><X size={14} /></button>
            </div>
          ) : (
            <label className="cursor-pointer flex items-center gap-2 p-3 border border-dashed border-slate-300 rounded-xl hover:bg-slate-50 transition-colors">
              <Upload size={14} className="text-slate-400" />
              <span className="text-sm text-slate-500">Upload image, PDF, or video</span>
              <input type="file" className="hidden" accept="image/*,video/*,.pdf" onChange={(e) => setMediaFile(e.target.files[0])} />
            </label>
          )}
        </div>
      </div>

      {/* Recipients */}
      <div className="card p-5 space-y-4">
        <h3 className="font-bold text-slate-700 text-sm flex items-center gap-2">
          <span className="w-6 h-6 rounded-full bg-[#25D366] text-white text-xs font-bold flex items-center justify-center flex-shrink-0">3</span>
          Recipients
        </h3>
        <Recipients
          contacts={contacts} groups={groups} countryCode={countryCode} setCountryCode={setCountryCode}
          targetMode={targetMode} setTargetMode={setTargetMode} manualNumbers={manualNumbers}
          setManualNumbers={setManualNumbers} selectedGroup={selectedGroup} setSelectedGroup={setSelectedGroup}
          phoneCount={phoneCount} getPhoneNumbers={getPhoneNumbers}
        />
      </div>

      {/* Delay */}
      <div className="card p-5 space-y-4">
        <h3 className="font-bold text-slate-700 text-sm flex items-center gap-2">
          <span className="w-6 h-6 rounded-full bg-[#25D366] text-white text-xs font-bold flex items-center justify-center flex-shrink-0">4</span>
          Sending Pace
        </h3>
        {pace && (
          <p className="text-sm text-slate-600">
            {pace.default_delay_min}–{pace.default_delay_max}s between messages
            {Number(pace.break_every) > 0 && <> · a {pace.break_min_minutes}–{pace.break_max_minutes} min break about every {pace.break_every}</>}
            {Number(pace.daily_limit) > 0 && <> · up to {pace.daily_limit} a day</>}
            {pace.send_hours_enabled === '1' && <> · only {pace.send_hours_start}–{pace.send_hours_end}</>}
          </p>
        )}
        <a href="#/settings" className="text-xs font-semibold text-[#128C7E] hover:underline">Change in Settings</a>
      </div>

      {/* Progress */}
      {progress && (
        <div className="card p-5 space-y-3 fade-in">
          <div className="flex items-center justify-between">
            <span className={`font-bold text-sm ${progress.current === 'Cancelled.' ? 'text-amber-600' : 'text-slate-800'}`}>
              {sending ? 'Sending…' : progress.current === 'Cancelled.' ? 'Cancelled' : progress.current.startsWith('Stopped') ? 'Stopped' : 'Complete'}
            </span>
            <div className="flex items-center gap-3 text-xs">
              <span className="flex items-center gap-1 text-emerald-600 font-semibold"><CheckCircle size={12} />{progress.sent} sent</span>
              {progress.failed > 0 && <span className="flex items-center gap-1 text-red-500 font-semibold"><XCircle size={12} />{progress.failed} failed</span>}
              <span className="text-slate-400">{progress.total} total</span>
            </div>
          </div>
          <div className="progress-track">
            <div className={`h-1.5 rounded-full transition-all duration-500 ${progress.current === 'Cancelled.' ? 'bg-amber-400' : 'bg-[#25D366]'}`} style={{ width: `${pct}%` }} />
          </div>
          <p className="text-xs text-slate-400 font-mono">{progress.current}</p>
          {errors.length > 0 && (
            <div className="mt-1 space-y-1 max-h-28 overflow-y-auto bg-red-50 rounded-xl p-3">
              {errors.map((e, i) => (
                <div key={i} className="text-xs text-red-600 flex items-start gap-1.5">
                  <XCircle size={11} className="mt-0.5 shrink-0" />
                  <span><span className="font-mono">{e.phone}</span>: {e.error}</span>
                </div>
              ))}
            </div>
          )}
          {/* Cancel button while sending */}
          {sending && sendId && (
            <button
              onClick={async () => {
                try { await api('/api/messages/cancel-bulk', { method: 'POST', body: JSON.stringify({ sendId }) }) } catch {}
              }}
              className="btn-danger w-full"
            >
              <Square size={14} />Stop Sending
            </button>
          )}
          {/* Reset button after completion or cancellation */}
          {!sending && (
            <button
              onClick={() => { setProgress(null); setSendId(null); setErrors([]) }}
              className="btn-secondary w-full justify-center"
            >
              <RefreshCw size={13} />Reset / New Send
            </button>
          )}
        </div>
      )}

      <button
        onClick={handleSend}
        disabled={sending || !deviceId || !messageText.trim() || phoneCount === 0}
        className="btn-primary w-full py-3 text-base"
      >
        {sending ? <><span className="spinner-sm" />Sending…</> : <><Send size={16} />Send to {phoneCount || 0} Recipients</>}
      </button>
    </div>
  )
}

// ─── Main component ────────────────────────────────────────────────────────────
export default function SendMessage() {
  const [sendMode, setSendMode] = useState('device')
  const [contacts, setContacts] = useState([])
  const [groups, setGroups]     = useState([])

  useEffect(() => {
    Promise.all([api('/api/contacts?limit=5000'), api('/api/contacts/groups')])
      .then(([r, g]) => { setContacts(r.contacts || r); setGroups(g) })
      .catch(console.error)
  }, [])

  return (
    <div className="space-y-5 fade-in max-w-2xl">
      <div>
        <h1 className="page-title">Send Message</h1>
        <p className="page-subtitle">Send bulk WhatsApp messages to your contacts</p>
      </div>

      {/* Mode toggle */}
      {META_API && (
      <div className="card p-4">
        <div className="flex items-center gap-3">
          <div className="flex gap-1.5 bg-slate-100 rounded-xl p-1">
            <button
              onClick={() => setSendMode('meta')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
                sendMode === 'meta' ? 'bg-white shadow-sm text-[#25D366]' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <Wifi size={14} />Meta API
            </button>
            <button
              onClick={() => setSendMode('device')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
                sendMode === 'device' ? 'bg-white shadow-sm text-slate-700' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <Smartphone size={14} />Device (Baileys)
            </button>
          </div>
          {sendMode === 'meta' && (
            <p className="text-xs text-slate-400">Sends via WhatsApp Business Cloud API using approved templates</p>
          )}
          {sendMode === 'device' && (
            <p className="text-xs text-slate-400">Sends via connected WhatsApp device — any message text</p>
          )}
        </div>
      </div>
      )}

      {META_API && sendMode === 'meta'
        ? <MetaSendPanel contacts={contacts} groups={groups} />
        : <DeviceSendPanel contacts={contacts} groups={groups} />}
    </div>
  )
}
