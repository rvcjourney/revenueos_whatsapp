import React, { useState, useEffect } from 'react'
import { Plus, Pencil, Trash2, ToggleLeft, ToggleRight, MessageSquare } from 'lucide-react'
import { api } from '../App'

function RuleForm({ initial = {}, onSave, onCancel }) {
  const [form, setForm] = useState({ keyword: '', match_type: 'contains', reply_message: '', media_path: '', is_active: true, ...initial })
  const [mediaFiles, setMediaFiles] = useState([])
  const [saving, setSaving] = useState(false)
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  useEffect(() => { api('/api/media').then(setMediaFiles).catch(() => {}) }, [])

  async function handleSubmit(e) {
    e.preventDefault()
    setSaving(true)
    try { await onSave(form) } finally { setSaving(false) }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="label">Keyword *</label>
          <input className="input" required value={form.keyword} onChange={(e) => set('keyword', e.target.value)} placeholder="e.g. price, help, stop" />
        </div>
        <div>
          <label className="label">Match Type</label>
          <select className="input" value={form.match_type} onChange={(e) => set('match_type', e.target.value)}>
            <option value="contains">Contains keyword</option>
            <option value="exact">Exact match</option>
          </select>
        </div>
        <div className="col-span-2">
          <label className="label">Reply Message *</label>
          <textarea className="input resize-none" rows={4} required value={form.reply_message}
            onChange={(e) => set('reply_message', e.target.value)}
            placeholder="Thanks for contacting us! We'll get back to you shortly." />
        </div>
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
            <span className="text-sm text-slate-700 font-medium">Active</span>
          </label>
        </div>
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Saving…' : 'Save Rule'}</button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  )
}

export default function AutoReply() {
  const [rules, setRules] = useState([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(null)
  const [showForm, setShowForm] = useState(false)

  const load = async () => {
    setLoading(true)
    try { setRules(await api('/api/autoreply')) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  async function handleSave(form) {
    if (form.id) {
      const u = await api(`/api/autoreply/${form.id}`, { method: 'PUT', body: JSON.stringify(form) })
      setRules((p) => p.map((r) => (r.id === form.id ? u : r)))
    } else {
      const c = await api('/api/autoreply', { method: 'POST', body: JSON.stringify(form) })
      setRules((p) => [c, ...p])
    }
    setEditing(null)
    setShowForm(false)
  }

  async function handleDelete(id) {
    if (!confirm('Delete this rule?')) return
    try {
      await api(`/api/autoreply/${id}`, { method: 'DELETE' })
      setRules((p) => p.filter((r) => r.id !== id))
    } catch (e) { alert('Delete failed: ' + e.message) }
  }

  async function handleToggle(id) {
    try {
      const r = await api(`/api/autoreply/${id}/toggle`, { method: 'PATCH' })
      setRules((p) => p.map((x) => (x.id === id ? { ...x, is_active: r.is_active } : x)))
    } catch (e) { alert('Error: ' + e.message) }
  }

  return (
    <div className="space-y-6 fade-in">
      <div className="page-header">
        <div>
          <h1 className="page-title">Auto Reply Rules</h1>
          <p className="page-subtitle">Automatically reply when keywords are detected</p>
        </div>
        <button onClick={() => { setEditing(null); setShowForm(true) }} className="btn-primary">
          <Plus size={15} />Add Rule
        </button>
      </div>

      {(showForm || editing) && (
        <div className="card p-6 fade-in">
          <h3 className="font-bold text-slate-800 mb-5">{editing ? 'Edit Rule' : 'New Auto Reply Rule'}</h3>
          <RuleForm initial={editing || {}} onSave={handleSave} onCancel={() => { setEditing(null); setShowForm(false) }} />
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-48"><div className="spinner" /></div>
      ) : rules.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mb-4">
              <MessageSquare size={28} className="text-slate-300" />
            </div>
            <p className="text-slate-600 font-semibold mb-1">No auto-reply rules yet</p>
            <p className="text-slate-400 text-sm mb-5">Create rules to automatically respond to incoming messages.</p>
            <button onClick={() => setShowForm(true)} className="btn-primary">Add Your First Rule</button>
          </div>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/50">
                  <th className="table-header text-left">Keyword</th>
                  <th className="table-header text-left">Match</th>
                  <th className="table-header text-left">Reply</th>
                  <th className="table-header text-left">Media</th>
                  <th className="table-header text-left">Status</th>
                  <th className="table-header text-left">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id} className={`table-row ${!r.is_active ? 'opacity-50' : ''}`}>
                    <td className="table-cell font-mono font-bold text-slate-800">"{r.keyword}"</td>
                    <td className="table-cell"><span className="badge-gray">{r.match_type}</span></td>
                    <td className="table-cell text-slate-500 max-w-xs truncate">{r.reply_message}</td>
                    <td className="table-cell">
                      {r.media_path ? <span className="badge-blue">Yes</span> : <span className="text-slate-300">—</span>}
                    </td>
                    <td className="table-cell">
                      <button onClick={() => handleToggle(r.id)} className="flex items-center gap-1.5">
                        {r.is_active
                          ? <><ToggleRight size={20} className="text-[#25D366]" /><span className="text-xs font-semibold text-emerald-600">Active</span></>
                          : <><ToggleLeft size={20} className="text-slate-400" /><span className="text-xs text-slate-500">Inactive</span></>}
                      </button>
                    </td>
                    <td className="table-cell">
                      <div className="flex items-center gap-1">
                        <button onClick={() => setEditing(r)} className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors"><Pencil size={13} /></button>
                        <button onClick={() => handleDelete(r.id)} className="p-1.5 hover:bg-red-50 rounded-lg text-red-400 transition-colors"><Trash2 size={13} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
