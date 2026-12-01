import React, { useState, useEffect } from 'react'
import { Star, Plus, Pencil, Trash2, ToggleLeft, ToggleRight, X, Info } from 'lucide-react'
import { api } from '../App'

export default function WelcomeMessage() {
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  const [mediaFiles, setMediaFiles] = useState([])
  const [form, setForm] = useState({ message_text: '', media_path: '', is_active: true })
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const load = async () => {
    setLoading(true)
    try {
      const [msgs, media] = await Promise.all([api('/api/autoreply/welcome'), api('/api/media')])
      setMessages(msgs)
      setMediaFiles(media)
    } catch (e) { console.error(e) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  useEffect(() => {
    if (editing) setForm({ message_text: editing.message_text, media_path: editing.media_path || '', is_active: !!editing.is_active })
    else setForm({ message_text: '', media_path: '', is_active: true })
  }, [editing])

  async function handleSave(e) {
    e.preventDefault()
    try {
      if (editing) {
        const u = await api(`/api/autoreply/welcome/${editing.id}`, { method: 'PUT', body: JSON.stringify(form) })
        setMessages((p) => p.map((m) => (m.id === editing.id ? u : m)))
      } else {
        const c = await api('/api/autoreply/welcome', { method: 'POST', body: JSON.stringify(form) })
        setMessages((p) => [c, ...p])
      }
      setEditing(null)
      setShowForm(false)
    } catch (e) { alert(e.message) }
  }

  async function handleDelete(id) {
    if (!confirm('Delete this welcome message?')) return
    try {
      await api(`/api/autoreply/welcome/${id}`, { method: 'DELETE' })
      setMessages((p) => p.filter((m) => m.id !== id))
    } catch (e) { alert('Delete failed: ' + e.message) }
  }

  async function handleToggle(id) {
    try {
      const r = await api(`/api/autoreply/welcome/${id}/toggle`, { method: 'PATCH' })
      setMessages((p) => p.map((m) => (m.id === id ? { ...m, is_active: r.is_active } : m)))
    } catch (e) { alert('Error: ' + e.message) }
  }

  return (
    <div className="space-y-6 fade-in max-w-2xl">
      <div className="page-header">
        <div>
          <h1 className="page-title">Welcome Message</h1>
          <p className="page-subtitle">Automatically greet new contacts on first message</p>
        </div>
        <button onClick={() => { setEditing(null); setShowForm(true) }} className="btn-primary">
          <Plus size={15} />Add Welcome Message
        </button>
      </div>

      {/* Info */}
      <div className="alert-info">
        <Info size={16} className="flex-shrink-0 mt-0.5 text-blue-500" />
        <div>
          <p className="font-semibold text-blue-800">How it works</p>
          <p className="text-blue-700 mt-0.5">When someone messages you for the first time, this message is automatically sent back to them after 2 seconds.</p>
        </div>
      </div>

      {/* Form */}
      {(showForm || editing) && (
        <div className="card p-6 fade-in">
          <div className="flex items-center justify-between mb-5">
            <h3 className="font-bold text-slate-800">{editing ? 'Edit Welcome Message' : 'New Welcome Message'}</h3>
            <button onClick={() => { setShowForm(false); setEditing(null) }} className="p-2 hover:bg-slate-100 rounded-xl text-slate-400"><X size={15} /></button>
          </div>
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="label">Message Text *</label>
              <textarea className="input resize-none" rows={5} required value={form.message_text}
                onChange={(e) => set('message_text', e.target.value)}
                placeholder="Hi! 👋 Welcome! Thanks for reaching out. We'll respond shortly…" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Attach Media (optional)</label>
                <select className="input" value={form.media_path} onChange={(e) => set('media_path', e.target.value)}>
                  <option value="">No media</option>
                  {mediaFiles.map((f) => <option key={f.name} value={f.path}>{f.name}</option>)}
                </select>
              </div>
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-3 cursor-pointer">
                  <div className="relative">
                    <input type="checkbox" className="sr-only peer" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} />
                    <div className="w-10 h-5 bg-slate-200 rounded-full peer-checked:bg-[#25D366] transition-colors" />
                    <div className="absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-all peer-checked:translate-x-5" />
                  </div>
                  <span className="text-sm font-medium text-slate-700">Active</span>
                </label>
              </div>
            </div>
            <div className="flex gap-2">
              <button type="submit" className="btn-primary">Save</button>
              <button type="button" onClick={() => { setShowForm(false); setEditing(null) }} className="btn-secondary">Cancel</button>
            </div>
          </form>
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="flex items-center justify-center h-32"><div className="spinner" /></div>
      ) : messages.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mb-4">
              <Star size={28} className="text-slate-300" />
            </div>
            <p className="text-slate-600 font-semibold mb-1">No welcome messages</p>
            <p className="text-slate-400 text-sm mb-5">Set up a welcome message to greet new contacts automatically.</p>
            <button onClick={() => setShowForm(true)} className="btn-primary">Add Welcome Message</button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {messages.map((m) => (
            <div key={m.id} className={`card p-5 transition-all ${!m.is_active ? 'opacity-60' : ''}`}>
              <div className="flex items-start gap-4">
                <div className="flex-1">
                  <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">{m.message_text}</p>
                  {m.media_path && <p className="text-xs text-blue-500 mt-2 flex items-center gap-1">📎 Media attached</p>}
                  <div className="flex items-center gap-2 mt-3">
                    {m.is_active ? <span className="badge-green">Active</span> : <span className="badge-gray">Inactive</span>}
                    <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wide">Created {new Date(m.created_at).toLocaleDateString()}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button onClick={() => handleToggle(m.id)} className="p-2 hover:bg-slate-100 rounded-xl transition-colors">
                    {m.is_active
                      ? <ToggleRight size={22} className="text-[#25D366]" />
                      : <ToggleLeft size={22} className="text-slate-400" />}
                  </button>
                  <button onClick={() => setEditing(m)} className="p-2 hover:bg-slate-100 rounded-xl text-slate-500 transition-colors"><Pencil size={14} /></button>
                  <button onClick={() => handleDelete(m.id)} className="p-2 hover:bg-red-50 rounded-xl text-red-400 transition-colors"><Trash2 size={14} /></button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
