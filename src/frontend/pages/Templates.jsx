import React, { useState, useEffect, useRef } from 'react'
import { Plus, Pencil, Trash2, Eye, EyeOff, Image, FileText, Sparkles, X, Phone, Link, MessageSquare, Video, ZoomIn, Bold, Italic, Strikethrough, Code } from 'lucide-react'
import { api, mediaUrl } from '../App'

const VARIABLES = ['{name}', '{phone}', '{email}', '{city}', '{group}', '{custom}']

const BUTTON_ICONS = { QUICK_REPLY: MessageSquare, URL: Link, PHONE: Phone }
const BUTTON_LABELS = { QUICK_REPLY: 'Quick Reply', URL: 'URL Link', PHONE: 'Call' }

function TemplateForm({ initial = {}, onSave, onCancel }) {
  const parseButtons = (json) => { try { return json ? JSON.parse(json) : [] } catch { return [] } }

  const [form, setForm]       = useState({ name: '', message_text: '', media_path: '', media_type: '', ...initial })
  const [buttons, setButtons] = useState(parseButtons(initial.buttons_json))
  const [preview, setPreview] = useState(false)
  const [mediaFiles, setMediaFiles] = useState([])
  const [saving, setSaving]   = useState(false)
  const textareaRef           = useRef(null)

  useEffect(() => { api('/api/media').then(setMediaFiles).catch(() => {}) }, [])

  function insertVar(v) { setForm((f) => ({ ...f, message_text: f.message_text + v })) }

  function wrapSelection(marker, closeMarker) {
    const el = textareaRef.current
    if (!el) return
    const start = el.selectionStart
    const end   = el.selectionEnd
    const text  = form.message_text
    const close = closeMarker || marker
    const selected = text.slice(start, end)
    const newText = text.slice(0, start) + marker + selected + close + text.slice(end)
    setForm((f) => ({ ...f, message_text: newText }))
    // Restore cursor position after state update
    setTimeout(() => {
      el.focus()
      const newPos = selected.length > 0 ? end + marker.length + close.length : start + marker.length
      el.setSelectionRange(newPos, newPos)
    }, 0)
  }

  const FORMAT_BTNS = [
    { icon: Bold,          label: 'Bold',          action: () => wrapSelection('*') },
    { icon: Italic,        label: 'Italic',        action: () => wrapSelection('_') },
    { icon: Strikethrough, label: 'Strikethrough', action: () => wrapSelection('~') },
    { icon: Code,          label: 'Monospace',     action: () => wrapSelection('```') },
  ]

  function addButton(type) {
    if (buttons.length >= 3) return
    const defaults = { QUICK_REPLY: { type, text: '' }, URL: { type, text: '', url: '' }, PHONE: { type, text: '', phone: '' } }
    setButtons((b) => [...b, defaults[type]])
  }

  function updateButton(i, k, v) {
    setButtons((b) => b.map((btn, idx) => idx === i ? { ...btn, [k]: v } : btn))
  }

  function removeButton(i) {
    setButtons((b) => b.filter((_, idx) => idx !== i))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setSaving(true)
    try {
      await onSave({
        ...form,
        buttons_json: buttons.length ? JSON.stringify(buttons) : null,
      })
    } finally { setSaving(false) }
  }

  const previewText = form.message_text
    .replace(/\{name\}/g, 'Rahul')
    .replace(/\{phone\}/g, '+91 98765 43210')
    .replace(/\{city\}/g, 'Mumbai')
    .replace(/\{custom\}/g, 'Gold Member')

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Name */}
      <div>
        <label className="label">Template Name *</label>
        <input className="input" required value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          placeholder="e.g. Welcome Offer" />
      </div>

      {/* Message body */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="label mb-0">Message Text *</label>
          <div className="flex gap-1 flex-wrap">
            {VARIABLES.map((v) => (
              <button key={v} type="button" onClick={() => insertVar(v)}
                className="text-xs px-2 py-1 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100 font-mono transition-colors">
                {v}
              </button>
            ))}
          </div>
        </div>

        {/* Formatting toolbar */}
        <div className="flex items-center gap-1 mb-1 p-1.5 bg-slate-50 border border-slate-200 rounded-t-xl border-b-0">
          {FORMAT_BTNS.map(({ icon: Icon, label, action }) => (
            <button
              key={label}
              type="button"
              title={label}
              onClick={action}
              className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition-colors"
            >
              <Icon size={14} />
            </button>
          ))}
          <div className="w-px h-4 bg-slate-300 mx-1" />
          <span className="text-[10px] text-slate-400">Select text then click format</span>
        </div>

        <textarea
          ref={textareaRef}
          className="input resize-none rounded-t-none border-t-0"
          rows={5}
          required
          value={form.message_text}
          onChange={(e) => setForm((f) => ({ ...f, message_text: e.target.value }))}
          placeholder="Hi {name}, check out our latest offer…"
        />
        <p className="text-xs text-slate-400 mt-1">{form.message_text.length} characters
          <span className="ml-3 text-slate-300">*bold* _italic_ ~strikethrough~ ```mono```</span>
        </p>
      </div>

      {/* Media */}
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Image / Media (optional)</label>
            <select className="input" value={form.media_path}
              onChange={(e) => {
                const path = e.target.value
                const file = mediaFiles.find((f) => f.path === path)
                setForm((f) => ({
                  ...f,
                  media_path: path,
                  media_type: path ? (file?.mediaType || f.media_type || '') : '',
                }))
              }}>
              <option value="">No image/media</option>
              {mediaFiles.map((f) => <option key={f.name} value={f.path}>{f.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Media Type</label>
            <select className="input" value={form.media_type}
              onChange={(e) => setForm((f) => ({ ...f, media_type: e.target.value }))}>
              <option value="">Select type</option>
              <option value="image">Image</option>
              <option value="video">Video</option>
              <option value="document">Document / PDF</option>
            </select>
          </div>
        </div>

        {/* Media preview */}
        {form.media_path && (
          <div className="flex items-start gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200 fade-in">
            {form.media_type === 'image' ? (
              <img
                src={mediaUrl(form.media_path)}
                alt="preview"
                className="w-20 h-20 object-cover rounded-lg border border-slate-200 flex-shrink-0"
                onError={(e) => { e.target.style.display = 'none' }}
              />
            ) : form.media_type === 'video' ? (
              <div className="w-20 h-20 bg-slate-800 rounded-lg flex items-center justify-center flex-shrink-0">
                <Video size={22} className="text-white" />
              </div>
            ) : (
              <div className="w-20 h-20 bg-orange-50 rounded-lg border border-orange-100 flex items-center justify-center flex-shrink-0">
                <FileText size={22} className="text-orange-400" />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-700 truncate">
                {form.media_path.split('/').pop()}
              </p>
              <p className="text-xs text-slate-400 mt-0.5 capitalize">{form.media_type || 'file'} attached</p>
              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, media_path: '', media_type: '' }))}
                className="text-xs text-red-400 hover:text-red-600 mt-1.5 transition-colors"
              >
                Remove
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Buttons */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <div>
            <label className="label mb-0">Reply Buttons (optional, max 3)</label>
            <p className="text-[11px] text-slate-400 mt-0.5">Add quick-reply, URL, or call buttons to your message</p>
          </div>
          <div className="flex gap-1.5">
            {[
              ['QUICK_REPLY', 'Reply', MessageSquare],
              ['URL',         'URL',   Link],
              ['PHONE',       'Call',  Phone],
            ].map(([type, label, Icon]) => (
              <button key={type} type="button"
                disabled={buttons.length >= 3}
                onClick={() => addButton(type)}
                className="flex items-center gap-1 text-xs px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg font-medium text-slate-600 disabled:opacity-40 transition-colors">
                <Icon size={11} />+ {label}
              </button>
            ))}
          </div>
        </div>

        {buttons.length === 0 && (
          <p className="text-xs text-slate-300 italic">No buttons added. Buttons let recipients tap a reply without typing.</p>
        )}

        <div className="space-y-2">
          {buttons.map((b, i) => {
            const Icon = BUTTON_ICONS[b.type] || MessageSquare
            return (
              <div key={i} className="flex items-start gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
                <div className="flex items-center gap-1.5 mt-1.5 flex-shrink-0">
                  <div className={`w-6 h-6 rounded-lg flex items-center justify-center ${
                    b.type === 'QUICK_REPLY' ? 'bg-[#25D366]/10' : b.type === 'URL' ? 'bg-blue-50' : 'bg-amber-50'
                  }`}>
                    <Icon size={11} className={b.type === 'QUICK_REPLY' ? 'text-[#25D366]' : b.type === 'URL' ? 'text-blue-500' : 'text-amber-500'} />
                  </div>
                  <span className="text-[10px] font-bold text-slate-500">{BUTTON_LABELS[b.type]}</span>
                </div>
                <div className="flex-1 space-y-1.5">
                  <input className="input text-sm h-8 py-0" placeholder="Button label (e.g. Interested)" value={b.text}
                    onChange={(e) => updateButton(i, 'text', e.target.value)} maxLength={25} />
                  {b.type === 'URL' && (
                    <input className="input text-xs h-8 py-0" placeholder="https://example.com" value={b.url || ''}
                      onChange={(e) => updateButton(i, 'url', e.target.value)} />
                  )}
                  {b.type === 'PHONE' && (
                    <input className="input text-xs h-8 py-0 font-mono" placeholder="+919876543210" value={b.phone || ''}
                      onChange={(e) => updateButton(i, 'phone', e.target.value)} />
                  )}
                </div>
                <button type="button" onClick={() => removeButton(i)} className="text-slate-300 hover:text-red-400 mt-1.5 p-0.5 transition-colors">
                  <X size={14} />
                </button>
              </div>
            )
          })}
        </div>
      </div>

      {/* Live preview */}
      {preview && (
        <div className="fade-in">
          <p className="label mb-2">WhatsApp Preview</p>
          <div className="bg-[#E5DDD5] rounded-2xl p-4 max-w-xs shadow-inner">
            <div className="bg-white rounded-xl shadow-sm overflow-hidden">
              {form.media_path && form.media_type === 'image' && (
                <img
                  src={mediaUrl(form.media_path)}
                  alt="header"
                  className="w-full h-36 object-cover"
                  onError={(e) => { e.target.style.display='none' }}
                />
              )}
              {form.media_path && form.media_type === 'video' && (
                <div className="h-32 bg-slate-800 flex items-center justify-center rounded-t-xl">
                  <Video size={22} className="text-white" /><span className="text-white text-xs ml-2">Video</span>
                </div>
              )}
              <div className="p-3">
                <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">{previewText || 'Your message will appear here…'}</p>
                <p className="text-[10px] text-slate-400 text-right mt-1">12:00 ✓✓</p>
              </div>
              {buttons.length > 0 && (
                <div className="border-t border-slate-100">
                  {buttons.map((b, i) => {
                    const Icon = BUTTON_ICONS[b.type] || MessageSquare
                    return (
                      <div key={i} className={`flex items-center justify-center gap-1.5 py-2.5 text-sm font-medium text-[#00a884] ${i > 0 ? 'border-t border-slate-100' : ''}`}>
                        <Icon size={13} />
                        {b.text || `Button ${i + 1}`}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="flex gap-2 pt-1">
        <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Saving…' : 'Save Template'}</button>
        <button type="button" onClick={() => setPreview((p) => !p)} className="btn-secondary">
          {preview ? <EyeOff size={14} /> : <Eye size={14} />}{preview ? 'Hide Preview' : 'Preview'}
        </button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  )
}

export default function Templates() {
  const [templates, setTemplates] = useState([])
  const [loading, setLoading]     = useState(true)
  const [editing, setEditing]     = useState(null)
  const [showForm, setShowForm]   = useState(false)

  const load = async () => {
    setLoading(true)
    try { setTemplates(await api('/api/templates')) }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  async function handleSave(form) {
    if (form.id) {
      const u = await api(`/api/templates/${form.id}`, { method: 'PUT', body: JSON.stringify(form) })
      setTemplates((p) => p.map((t) => t.id === form.id ? u : t))
    } else {
      const c = await api('/api/templates', { method: 'POST', body: JSON.stringify(form) })
      setTemplates((p) => [c, ...p])
    }
    setEditing(null)
    setShowForm(false)
  }

  async function handleDelete(id) {
    if (!confirm('Delete this template?')) return
    try {
      await api(`/api/templates/${id}`, { method: 'DELETE' })
      setTemplates((p) => p.filter((t) => t.id !== id))
    } catch (e) { alert('Delete failed: ' + e.message) }
  }

  const parseButtons = (json) => { try { return json ? JSON.parse(json) : [] } catch { return [] } }

  return (
    <div className="space-y-6 fade-in">
      <div className="page-header">
        <div>
          <h1 className="page-title">Templates</h1>
          <p className="page-subtitle">{templates.length} message templates</p>
        </div>
        <button onClick={() => { setEditing(null); setShowForm(true) }} className="btn-primary">
          <Plus size={15} />New Template
        </button>
      </div>

      {/* Form modal */}
      {(showForm || editing) && (
        <div className="modal-backdrop" onClick={() => { setEditing(null); setShowForm(false) }}>
          <div className="modal-box max-w-2xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-6 border-b border-slate-100">
              <h3 className="font-bold text-slate-900 text-lg">{editing ? 'Edit Template' : 'New Template'}</h3>
              <button onClick={() => { setEditing(null); setShowForm(false) }} className="p-2 hover:bg-slate-100 rounded-xl text-slate-400"><X size={16} /></button>
            </div>
            <div className="p-6">
              <TemplateForm initial={editing || {}} onSave={handleSave} onCancel={() => { setEditing(null); setShowForm(false) }} />
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-48"><div className="spinner" /></div>
      ) : templates.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mb-4">
              <FileText size={28} className="text-slate-300" />
            </div>
            <p className="text-slate-600 font-semibold mb-1">No templates yet</p>
            <p className="text-slate-400 text-sm mb-5">Create reusable message templates to speed up your campaigns.</p>
            <button onClick={() => setShowForm(true)} className="btn-primary">Create Template</button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {templates.map((t) => {
            const btns = parseButtons(t.buttons_json)
            return (
              <div key={t.id} className="card-hover flex flex-col overflow-hidden">
                {/* Image thumbnail at the top of the card */}
                {t.media_path && t.media_type === 'image' && (
                  <div className="relative h-36 bg-slate-100 overflow-hidden group/img">
                    <img
                      src={mediaUrl(t.media_path)}
                      alt={t.media_path.split('/').pop()}
                      className="w-full h-full object-cover"
                      onError={(e) => { e.target.parentElement.style.display = 'none' }}
                    />
                    <div className="absolute inset-0 bg-black/0 group-hover/img:bg-black/20 transition-colors flex items-center justify-center">
                      <ZoomIn size={20} className="text-white opacity-0 group-hover/img:opacity-100 transition-opacity" />
                    </div>
                    <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/50 to-transparent px-3 py-2">
                      <p className="text-white text-[10px] font-medium truncate">{t.media_path.split('/').pop()}</p>
                    </div>
                  </div>
                )}
                {t.media_path && t.media_type === 'video' && (
                  <div className="h-24 bg-slate-800 flex items-center justify-center gap-2">
                    <Video size={18} className="text-white" />
                    <span className="text-white text-xs font-medium truncate max-w-32">{t.media_path.split('/').pop()}</span>
                  </div>
                )}
                {t.media_path && t.media_type === 'document' && (
                  <div className="h-16 bg-orange-50 border-b border-orange-100 flex items-center gap-3 px-4">
                    <FileText size={18} className="text-orange-400 flex-shrink-0" />
                    <p className="text-xs text-orange-700 font-medium truncate">{t.media_path.split('/').pop()}</p>
                  </div>
                )}

                <div className="p-4 flex flex-col gap-3 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-lg bg-[#25D366]/10 flex items-center justify-center flex-shrink-0">
                        <Sparkles size={12} className="text-[#25D366]" />
                      </div>
                      <h3 className="font-bold text-slate-800 text-sm leading-tight">{t.name}</h3>
                    </div>
                    {btns.length > 0 && (
                      <span className="badge-green flex-shrink-0"><MessageSquare size={10} />{btns.length} btn{btns.length > 1 ? 's' : ''}</span>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 whitespace-pre-wrap line-clamp-4 flex-1 bg-slate-50 rounded-xl p-3 leading-relaxed">
                    {t.message_text}
                  </p>

                  {/* Button chips */}
                  {btns.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {btns.map((b, i) => {
                        const Icon = BUTTON_ICONS[b.type] || MessageSquare
                        return (
                          <span key={i} className="flex items-center gap-1 text-[10px] text-[#00a884] bg-emerald-50 border border-emerald-100 px-2 py-1 rounded-lg font-medium">
                            <Icon size={9} />{b.text || `Button ${i + 1}`}
                          </span>
                        )
                      })}
                    </div>
                  )}

                  <div className="text-[10px] text-slate-400">Updated {new Date(t.updated_at).toLocaleDateString()}</div>

                  <div className="flex gap-2 pt-1 border-t border-slate-100">
                    <button onClick={() => setEditing(t)} className="btn-secondary flex-1 text-xs py-1.5">
                      <Pencil size={12} />Edit
                    </button>
                    <button onClick={() => handleDelete(t.id)} className="p-2 text-red-400 hover:bg-red-50 rounded-xl transition-colors">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
