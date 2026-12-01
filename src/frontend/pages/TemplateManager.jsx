import React, { useState, useEffect } from 'react'
import {
  FileText, RefreshCw, Plus, Trash2, CheckCircle2, Clock, XCircle,
  Loader2, ChevronDown, ChevronUp, Eye, Send, X, Info,
} from 'lucide-react'
import { api } from '../App'

const STATUS_BADGE = {
  APPROVED:  'badge-green',
  PENDING:   'badge-amber',
  REJECTED:  'badge-red',
  PAUSED:    'badge-gray',
}

const CATEGORIES = ['MARKETING', 'UTILITY', 'AUTHENTICATION']
const LANGUAGES  = [
  { code: 'en',    label: 'English' },
  { code: 'en_US', label: 'English (US)' },
  { code: 'hi',    label: 'Hindi' },
  { code: 'ta',    label: 'Tamil' },
  { code: 'te',    label: 'Telugu' },
  { code: 'mr',    label: 'Marathi' },
  { code: 'bn',    label: 'Bengali' },
  { code: 'gu',    label: 'Gujarati' },
  { code: 'kn',    label: 'Kannada' },
  { code: 'ml',    label: 'Malayalam' },
]

function StatusBadge({ status }) {
  const cls = STATUS_BADGE[status] || 'badge-gray'
  return <span className={cls}>{status || 'UNKNOWN'}</span>
}

function CategoryBadge({ cat }) {
  const map = { MARKETING: 'bg-purple-100 text-purple-700', UTILITY: 'bg-blue-100 text-blue-700', AUTHENTICATION: 'bg-amber-100 text-amber-700' }
  return <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${map[cat] || 'bg-slate-100 text-slate-600'}`}>{cat}</span>
}

function TemplatePreview({ tpl }) {
  const [open, setOpen] = useState(false)
  const buttons = (() => { try { return JSON.parse(tpl.buttons_json) } catch { return null } })()

  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        className="text-xs text-slate-400 hover:text-[#25D366] flex items-center gap-1 transition-colors"
      >
        <Eye size={11} />{open ? 'Hide' : 'Preview'}
        {open ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
      </button>
      {open && (
        <div className="mt-2 bg-[#ECE5DD] rounded-xl p-3 max-w-xs border border-slate-200 shadow-sm">
          {tpl.header_type && tpl.header_type !== 'NONE' && (
            <div className="bg-slate-200 rounded-lg h-16 flex items-center justify-center mb-2 text-xs text-slate-500">
              [{tpl.header_type} HEADER{tpl.header_content ? `: ${tpl.header_content}` : ''}]
            </div>
          )}
          <p className="text-sm text-slate-800 whitespace-pre-wrap">{tpl.message_text}</p>
          {tpl.footer_text && <p className="text-xs text-slate-500 mt-1">{tpl.footer_text}</p>}
          {buttons?.length > 0 && (
            <div className="mt-2 border-t border-slate-300 pt-2 space-y-1">
              {buttons.map((b, i) => (
                <div key={i} className="text-xs text-center text-blue-600 font-medium py-1 bg-white/60 rounded-lg">
                  {b.text}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const EMPTY_FORM = {
  name: '', category: 'MARKETING', language: 'en',
  headerType: 'NONE', headerText: '',
  body: '', footer: '',
  buttons: [],
}

function CreateModal({ onClose, onCreated }) {
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')

  function set(k, v) { setForm((f) => ({ ...f, [k]: v })) }

  function addButton(type) {
    if (form.buttons.length >= 3) return
    const btn = type === 'QUICK_REPLY' ? { type, text: '' }
              : type === 'URL'         ? { type, text: '', url: '' }
              :                          { type: 'PHONE', text: '', phone: '' }
    setForm((f) => ({ ...f, buttons: [...f.buttons, btn] }))
  }

  function updateButton(i, k, v) {
    setForm((f) => ({ ...f, buttons: f.buttons.map((b, idx) => idx === i ? { ...b, [k]: v } : b) }))
  }

  function removeButton(i) {
    setForm((f) => ({ ...f, buttons: f.buttons.filter((_, idx) => idx !== i) }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!form.name.trim() || !form.body.trim()) return setError('Name and body are required.')
    // Validate variables are sequential: {{1}}, {{2}}, {{3}}...
    const nums = [...new Set((form.body.match(/\{\{(\d+)\}\}/g) || []).map((v) => parseInt(v.replace(/\D/g, ''))))].sort((a, b) => a - b)
    if (nums.length > 0 && nums[0] !== 1) return setError('Variables must start from {{1}}.')
    for (let i = 1; i < nums.length; i++) {
      if (nums[i] !== nums[i - 1] + 1) return setError(`Variable {{${nums[i - 1] + 1}}} is missing. Variables must be sequential.`)
    }
    setSaving(true)
    setError('')
    try {
      await api('/api/meta/templates', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          category: form.category,
          language: form.language,
          header: form.headerType !== 'NONE' ? { type: form.headerType, text: form.headerText } : null,
          body: form.body,
          footer: form.footer || null,
          buttons: form.buttons.length ? form.buttons : null,
        }),
      })
      onCreated()
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  const varHints = [...new Set((form.body.match(/\{\{\d+\}\}/g) || []))]

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 className="font-bold text-slate-900 text-base">Create New Template</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600"><X size={18} /></button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="alert-warn text-sm"><Info size={14} className="flex-shrink-0" />{error}</div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Template Name <span className="text-red-400">*</span></label>
              <input className="input font-mono text-sm" placeholder="order_confirmation" value={form.name}
                onChange={(e) => set('name', e.target.value)} required />
              <p className="text-[11px] text-slate-400 mt-1">Lowercase, underscores only</p>
            </div>
            <div>
              <label className="label">Category</label>
              <select className="input" value={form.category} onChange={(e) => set('category', e.target.value)}>
                {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>

          <div>
            <label className="label">Language</label>
            <select className="input" value={form.language} onChange={(e) => set('language', e.target.value)}>
              {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
            </select>
          </div>

          <div>
            <label className="label">Header (optional)</label>
            <div className="flex gap-2 mb-2">
              {['NONE', 'TEXT', 'IMAGE'].map((t) => (
                <button type="button" key={t}
                  onClick={() => set('headerType', t)}
                  className={`seg-btn ${form.headerType === t ? 'seg-btn-active' : 'seg-btn-idle'}`}
                >{t}</button>
              ))}
            </div>
            {form.headerType === 'TEXT' && (
              <input className="input" placeholder="Header text…" value={form.headerText}
                onChange={(e) => set('headerText', e.target.value)} maxLength={60} />
            )}
            {form.headerType === 'IMAGE' && (
              <input className="input" placeholder="Image URL (HTTPS)…" value={form.headerText}
                onChange={(e) => set('headerText', e.target.value)} />
            )}
          </div>

          <div>
            <label className="label">Body <span className="text-red-400">*</span></label>
            <textarea className="input resize-none" rows={5} required
              placeholder={"Hello {{1}},\n\nYour order {{2}} has been confirmed.\n\nThank you!"}
              value={form.body} onChange={(e) => set('body', e.target.value)} />
            <div className="flex items-center justify-between mt-1">
              <p className="text-[11px] text-slate-400">Use &#123;&#123;1&#125;&#125; &#123;&#123;2&#125;&#125; etc. for variables ({varHints.length} found)</p>
              <p className="text-[11px] text-slate-400">{form.body.length}/1024</p>
            </div>
          </div>

          <div>
            <label className="label">Footer (optional)</label>
            <input className="input" placeholder="Footer text…" value={form.footer}
              onChange={(e) => set('footer', e.target.value)} maxLength={60} />
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="label mb-0">Buttons (optional, max 3)</label>
              <div className="flex gap-1">
                {['QUICK_REPLY', 'URL', 'PHONE'].map((t) => (
                  <button type="button" key={t}
                    disabled={form.buttons.length >= 3}
                    onClick={() => addButton(t)}
                    className="text-[10px] px-2 py-1 bg-slate-100 hover:bg-slate-200 rounded-lg font-medium text-slate-600 disabled:opacity-40"
                  >+ {t === 'QUICK_REPLY' ? 'Reply' : t}</button>
                ))}
              </div>
            </div>
            {form.buttons.map((b, i) => (
              <div key={i} className="flex items-start gap-2 mb-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
                <div className="flex-1 space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold text-slate-500 bg-slate-200 px-2 py-0.5 rounded-full">{b.type}</span>
                    <input className="input text-sm h-8 py-0 flex-1" placeholder="Button text" value={b.text}
                      onChange={(e) => updateButton(i, 'text', e.target.value)} maxLength={25} />
                  </div>
                  {b.type === 'URL' && (
                    <input className="input text-xs h-8 py-0" placeholder="https://example.com/{{1}}" value={b.url || ''}
                      onChange={(e) => updateButton(i, 'url', e.target.value)} />
                  )}
                  {b.type === 'PHONE' && (
                    <input className="input text-xs h-8 py-0 font-mono" placeholder="+919876543210" value={b.phone || ''}
                      onChange={(e) => updateButton(i, 'phone', e.target.value)} />
                  )}
                </div>
                <button type="button" onClick={() => removeButton(i)} className="text-slate-400 hover:text-red-500 mt-1"><X size={14} /></button>
              </div>
            ))}
          </div>

          <div className="alert-info text-xs">
            <Info size={13} className="flex-shrink-0 mt-0.5" />
            Templates submitted to Meta require review. Approval usually takes a few minutes to 24 hours.
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? <><Loader2 size={13} className="animate-spin" />Submitting…</> : <><Send size={13} />Submit to Meta</>}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default function TemplateManager() {
  const [templates, setTemplates]   = useState([])
  const [loading, setLoading]       = useState(true)
  const [syncing, setSyncing]       = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [deletingId, setDeletingId] = useState(null)
  const [filter, setFilter]         = useState('ALL')

  const load = async () => {
    setLoading(true)
    try { setTemplates(await api('/api/meta/templates')) }
    catch {}
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  async function handleSync() {
    setSyncing(true)
    try {
      const r = await api('/api/meta/templates/sync', { method: 'POST', body: '{}' })
      await load()
      alert(`Synced ${r.synced} templates from Meta.`)
    } catch (e) { alert('Sync failed: ' + e.message) }
    finally { setSyncing(false) }
  }

  async function handleDelete(tpl) {
    if (!confirm(`Delete template "${tpl.name}"? This removes it from Meta too.`)) return
    setDeletingId(tpl.id)
    try {
      await api('/api/meta/templates/' + encodeURIComponent(tpl.meta_template_name || tpl.name), { method: 'DELETE' })
      await load()
    } catch (e) { alert('Delete failed: ' + e.message) }
    finally { setDeletingId(null) }
  }

  const FILTERS = ['ALL', 'APPROVED', 'PENDING', 'REJECTED']
  const visible = filter === 'ALL' ? templates : templates.filter((t) => t.meta_template_status === filter)

  const counts = {
    ALL:      templates.length,
    APPROVED: templates.filter((t) => t.meta_template_status === 'APPROVED').length,
    PENDING:  templates.filter((t) => t.meta_template_status === 'PENDING').length,
    REJECTED: templates.filter((t) => t.meta_template_status === 'REJECTED').length,
  }

  return (
    <div className="space-y-6 fade-in">
      {showCreate && (
        <CreateModal
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); load() }}
        />
      )}

      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-title">Template Manager</h1>
          <p className="page-subtitle">Manage Meta WhatsApp message templates</p>
        </div>
        <div className="flex gap-2">
          <button onClick={handleSync} disabled={syncing} className="btn-secondary">
            {syncing ? <><Loader2 size={14} className="animate-spin" />Syncing…</> : <><RefreshCw size={14} />Sync from Meta</>}
          </button>
          <button onClick={() => setShowCreate(true)} className="btn-primary">
            <Plus size={14} />New Template
          </button>
        </div>
      </div>

      {/* Filter tabs */}
      <div className="flex gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`seg-btn flex items-center gap-1.5 ${filter === f ? 'seg-btn-active' : 'seg-btn-idle'}`}
          >
            {f}
            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
              filter === f ? 'bg-[#25D366] text-white' : 'bg-slate-200 text-slate-600'
            }`}>{counts[f]}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-20"><div className="spinner" /></div>
      ) : visible.length === 0 ? (
        <div className="empty-state py-20">
          <FileText size={40} className="text-slate-200 mb-3" />
          <p className="text-slate-500 font-medium mb-1">No templates found</p>
          <p className="text-slate-400 text-sm mb-4">Click "Sync from Meta" to fetch your approved templates, or create a new one.</p>
          <div className="flex gap-2 justify-center">
            <button onClick={handleSync} disabled={syncing} className="btn-secondary text-xs">
              <RefreshCw size={12} />Sync from Meta
            </button>
            <button onClick={() => setShowCreate(true)} className="btn-primary text-xs">
              <Plus size={12} />Create Template
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map((tpl) => (
            <div key={tpl.id} className="card p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <span className="font-bold text-slate-900 text-sm font-mono">{tpl.meta_template_name || tpl.name}</span>
                    <StatusBadge status={tpl.meta_template_status} />
                    <CategoryBadge cat={tpl.category} />
                    <span className="text-[10px] text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">{tpl.language_code}</span>
                    {tpl.variables_count > 0 && (
                      <span className="text-[10px] text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full font-semibold">
                        {tpl.variables_count} var{tpl.variables_count > 1 ? 's' : ''}
                      </span>
                    )}
                  </div>

                  {tpl.header_type && tpl.header_type !== 'NONE' && (
                    <p className="text-xs text-slate-400 mb-1">
                      Header: <span className="font-semibold text-slate-600">{tpl.header_type}{tpl.header_content ? ` — ${tpl.header_content}` : ''}</span>
                    </p>
                  )}

                  <p className="text-sm text-slate-600 whitespace-pre-wrap line-clamp-3">{tpl.message_text}</p>

                  {tpl.footer_text && (
                    <p className="text-xs text-slate-400 mt-1 italic">{tpl.footer_text}</p>
                  )}

                  <div className="mt-3">
                    <TemplatePreview tpl={tpl} />
                  </div>

                  {tpl.last_synced_at && (
                    <p className="text-[10px] text-slate-300 mt-2">
                      Last synced {new Date(tpl.last_synced_at).toLocaleString()}
                    </p>
                  )}
                </div>

                <button
                  onClick={() => handleDelete(tpl)}
                  disabled={deletingId === tpl.id}
                  className="text-slate-300 hover:text-red-500 transition-colors flex-shrink-0 p-1"
                  title="Delete template"
                >
                  {deletingId === tpl.id
                    ? <Loader2 size={15} className="animate-spin" />
                    : <Trash2 size={15} />}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {templates.length > 0 && (
        <div className="card p-4 bg-slate-50">
          <div className="flex items-center gap-6 text-xs text-slate-500">
            <span className="flex items-center gap-1.5"><CheckCircle2 size={13} className="text-emerald-500" />{counts.APPROVED} Approved</span>
            <span className="flex items-center gap-1.5"><Clock size={13} className="text-amber-500" />{counts.PENDING} Pending review</span>
            <span className="flex items-center gap-1.5"><XCircle size={13} className="text-red-500" />{counts.REJECTED} Rejected</span>
          </div>
        </div>
      )}
    </div>
  )
}
