import React, { useState, useEffect } from 'react'
import { Plus, Pencil, Trash2, Users, Megaphone, Building2, Phone, Mail, FileText } from 'lucide-react'
import { api } from '../App'

function ClientForm({ initial = {}, onSave, onCancel }) {
  const [form, setForm] = useState({ name: '', phone: '', email: '', description: '', ...initial })
  const [saving, setSaving] = useState(false)
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  async function handleSubmit(e) {
    e.preventDefault()
    setSaving(true)
    try { await onSave(form) } finally { setSaving(false) }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div className="col-span-2">
          <label className="label">Client / Business Name *</label>
          <input className="input" required value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. ABC Traders" />
        </div>
        <div>
          <label className="label">Phone</label>
          <input className="input" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="919876543210" />
        </div>
        <div>
          <label className="label">Email</label>
          <input className="input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="client@example.com" />
        </div>
        <div className="col-span-2">
          <label className="label">Notes / Description</label>
          <textarea className="input resize-none" rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Any notes about this client…" />
        </div>
      </div>
      <div className="flex gap-2 pt-1">
        <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Saving…' : initial.id ? 'Update Client' : 'Add Client'}</button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  )
}

export default function Clients() {
  const [clients, setClients] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)

  const load = async () => {
    setLoading(true)
    try { setClients(await api('/api/clients')) }
    catch (e) { console.error(e) }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  async function handleSave(form) {
    if (form.id) {
      const updated = await api(`/api/clients/${form.id}`, { method: 'PUT', body: JSON.stringify(form) })
      setClients((p) => p.map((c) => (c.id === form.id ? updated : c)))
    } else {
      const created = await api('/api/clients', { method: 'POST', body: JSON.stringify(form) })
      setClients((p) => [created, ...p])
    }
    setEditing(null)
    setShowForm(false)
  }

  async function handleDelete(cl) {
    const campaigns = cl.campaign_count || 0
    const contacts  = cl.contact_count  || 0
    const lines = [`Delete client "${cl.name}"?`]
    if (campaigns > 0) lines.push(`• ${campaigns} campaign${campaigns !== 1 ? 's' : ''} will be unlinked`)
    if (contacts  > 0) lines.push(`• ${contacts} contact${contacts  !== 1 ? 's' : ''} will be unlinked`)
    lines.push('Data will be kept but no longer associated with this client.')
    if (!confirm(lines.join('\n'))) return
    try {
      await api(`/api/clients/${cl.id}`, { method: 'DELETE' })
      setClients((p) => p.filter((c) => c.id !== cl.id))
    } catch (e) { alert('Delete failed: ' + e.message) }
  }

  return (
    <div className="space-y-6 fade-in">
      <div className="page-header">
        <div>
          <h1 className="page-title">Clients</h1>
          <p className="page-subtitle">Manage clients and associate campaigns with them</p>
        </div>
        <button onClick={() => { setEditing(null); setShowForm(true) }} className="btn-primary">
          <Plus size={15} />Add Client
        </button>
      </div>

      {(showForm || editing) && (
        <div className="card p-6 fade-in">
          <h3 className="font-bold text-slate-800 mb-5 text-base">{editing ? 'Edit Client' : 'New Client'}</h3>
          <ClientForm initial={editing || {}} onSave={handleSave} onCancel={() => { setShowForm(false); setEditing(null) }} />
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-48"><div className="spinner" /></div>
      ) : clients.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mb-4">
              <Building2 size={28} className="text-slate-300" />
            </div>
            <p className="text-slate-600 font-semibold mb-1">No clients yet</p>
            <p className="text-slate-400 text-sm mb-5 max-w-xs">Add your first client to start tracking campaigns per business.</p>
            <button onClick={() => setShowForm(true)} className="btn-primary">Add Client</button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {clients.map((cl) => (
            <div key={cl.id} className="card-hover p-5 flex flex-col gap-4">
              {/* Header */}
              <div className="flex items-start gap-3">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#25D366]/20 to-[#128C7E]/10 flex items-center justify-center flex-shrink-0">
                  <Building2 size={22} className="text-[#25D366]" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-bold text-slate-900 truncate">{cl.name}</h3>
                  {cl.phone && (
                    <p className="text-xs text-slate-500 font-mono mt-0.5 flex items-center gap-1">
                      <Phone size={10} />{cl.phone}
                    </p>
                  )}
                </div>
              </div>

              {cl.email && (
                <p className="text-xs text-slate-500 flex items-center gap-1.5">
                  <Mail size={12} className="text-slate-300" />{cl.email}
                </p>
              )}
              {cl.description && (
                <p className="text-sm text-slate-600 line-clamp-2 bg-slate-50 rounded-xl p-3">
                  <FileText size={12} className="inline mr-1.5 text-slate-300" />
                  {cl.description}
                </p>
              )}

              {/* Stats */}
              <div className="flex gap-4 pt-1">
                <div className="flex items-center gap-1.5 text-xs text-slate-500">
                  <div className="w-6 h-6 rounded-lg bg-[#25D366]/10 flex items-center justify-center">
                    <Megaphone size={11} className="text-[#25D366]" />
                  </div>
                  <span><strong className="text-slate-700">{cl.campaign_count || 0}</strong> campaigns</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-slate-500">
                  <div className="w-6 h-6 rounded-lg bg-blue-50 flex items-center justify-center">
                    <Users size={11} className="text-blue-500" />
                  </div>
                  <span><strong className="text-slate-700">{cl.contact_count || 0}</strong> contacts</span>
                </div>
              </div>

              {/* Actions */}
              <div className="flex gap-2 pt-1 border-t border-slate-100">
                <button
                  onClick={() => { setEditing(cl); setShowForm(false) }}
                  className="btn-secondary flex-1 text-xs py-1.5"
                >
                  <Pencil size={12} />Edit
                </button>
                <button
                  onClick={() => handleDelete(cl)}
                  className="p-2 text-red-400 hover:bg-red-50 rounded-xl transition-colors"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
