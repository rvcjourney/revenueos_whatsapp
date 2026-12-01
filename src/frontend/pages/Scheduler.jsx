import React, { useState, useEffect } from 'react'
import { Calendar, Plus, Clock, X } from 'lucide-react'
import { api } from '../App'
import { localInputToUtcIso } from '../utils/datetime'

function ScheduleForm({ onSave, onCancel }) {
  const [templates, setTemplates] = useState([])
  const [devices, setDevices] = useState([])
  const [groups, setGroups] = useState([])
  const [clients, setClients] = useState([])
  const [formLoading, setFormLoading] = useState(true)
  const [form, setForm] = useState({ name: '', template_id: '', device_id: '', contact_group: '', scheduled_at: '', client_id: '' })
  const [saving, setSaving] = useState(false)
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  useEffect(() => {
    Promise.all([api('/api/templates'), api('/api/devices'), api('/api/contacts/groups'), api('/api/clients')])
      .then(([t, d, g, cl]) => {
        setTemplates(t)
        setDevices(d.filter((x) => x.currentStatus === 'connected'))
        setGroups(g)
        setClients(cl)
      }).catch(console.error)
      .finally(() => setFormLoading(false))
  }, [])

  async function handleCreate(e) {
    e.preventDefault()
    if (!form.scheduled_at) return alert('Please set a schedule date/time')
    setSaving(true)
    try { await onSave({ ...form, scheduled_at: localInputToUtcIso(form.scheduled_at) }) }
    catch (e) { alert(e.message) }
    finally { setSaving(false) }
  }

  if (formLoading) {
    return <div className="flex items-center justify-center h-24"><div className="spinner" /></div>
  }

  return (
    <form onSubmit={handleCreate} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div className="col-span-2">
          <label className="label">Campaign Name *</label>
          <input className="input" required value={form.name} onChange={(e) => set('name', e.target.value)} />
        </div>
        {clients.length > 0 && (
          <div>
            <label className="label">Client</label>
            <select className="input" value={form.client_id} onChange={(e) => set('client_id', e.target.value)}>
              <option value="">No client</option>
              {clients.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="label">Template *</label>
          <select className="input" required value={form.template_id} onChange={(e) => set('template_id', e.target.value)}>
            <option value="">Select template…</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Device *</label>
          <select className="input" required value={form.device_id} onChange={(e) => set('device_id', e.target.value)}>
            <option value="">Select device…</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Contact Group</label>
          <select className="input" value={form.contact_group} onChange={(e) => set('contact_group', e.target.value)}>
            <option value="">All subscribed contacts</option>
            {groups.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Schedule Date & Time *</label>
          <input className="input" type="datetime-local" required value={form.scheduled_at} onChange={(e) => set('scheduled_at', e.target.value)} />
        </div>
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Scheduling…' : 'Schedule Campaign'}</button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  )
}

function StatusBadge({ status }) {
  const m = { completed: 'badge-blue', running: 'badge-green', paused: 'badge-amber', draft: 'badge-gray', cancelled: 'badge-red' }
  return <span className={m[status] || 'badge-gray'}>{status}</span>
}

export default function Scheduler() {
  const [campaigns, setCampaigns] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const c = await api('/api/campaigns')
      setCampaigns(c.filter((x) => x.scheduled_at))
    } catch (e) { console.error(e) }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  async function handleSave(form) {
    const c = await api('/api/campaigns', { method: 'POST', body: JSON.stringify(form) })
    setCampaigns((p) => [c, ...p].filter((x) => x.scheduled_at))
    setShowForm(false)
  }

  const upcoming = campaigns.filter((c) => new Date(c.scheduled_at) > new Date() && c.status === 'draft')
  const past = campaigns.filter((c) => new Date(c.scheduled_at) <= new Date() || c.status !== 'draft')

  return (
    <div className="space-y-6 fade-in">
      <div className="page-header">
        <div>
          <h1 className="page-title">Scheduler</h1>
          <p className="page-subtitle">Schedule campaigns for a future date and time</p>
        </div>
        <button onClick={() => setShowForm(true)} className="btn-primary"><Plus size={14} />Schedule Campaign</button>
      </div>

      {showForm && (
        <div className="card p-6 fade-in">
          <div className="flex items-center justify-between mb-5">
            <h3 className="font-bold text-slate-800">New Scheduled Campaign</h3>
            <button onClick={() => setShowForm(false)} className="p-2 hover:bg-slate-100 rounded-xl text-slate-400"><X size={15} /></button>
          </div>
          <ScheduleForm onSave={handleSave} onCancel={() => setShowForm(false)} />
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-48"><div className="spinner" /></div>
      ) : (
        <>
          {/* Upcoming */}
          <div className="card p-5">
            <h3 className="section-title mb-5">
              <Clock size={16} className="text-[#25D366]" />
              Upcoming
              <span className="ml-auto text-xs font-normal text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">{upcoming.length}</span>
            </h3>
            {upcoming.length === 0 ? (
              <div className="empty-state py-10">
                <Clock size={32} className="text-slate-200 mb-2" />
                <p className="text-slate-400 text-sm">No upcoming scheduled campaigns</p>
              </div>
            ) : (
              <div className="space-y-3">
                {upcoming.map((c) => (
                  <div key={c.id} className="flex items-center justify-between p-4 bg-emerald-50 rounded-2xl border border-emerald-100">
                    <div>
                      <p className="font-bold text-slate-800 text-sm">{c.name}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{c.template_name} · {c.total_contacts} contacts{c.client_name ? ` · ${c.client_name}` : ''}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-bold text-emerald-700">{new Date(c.scheduled_at).toLocaleDateString()}</p>
                      <p className="text-xs text-emerald-600">{new Date(c.scheduled_at).toLocaleTimeString()}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Past */}
          {past.length > 0 && (
            <div className="card p-5">
              <h3 className="section-title mb-5">
                <Calendar size={16} className="text-slate-400" />
                Past Scheduled
                <span className="ml-auto text-xs font-normal text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">{past.length}</span>
              </h3>
              <div className="space-y-2">
                {past.map((c) => (
                  <div key={c.id} className="flex items-center justify-between p-3.5 bg-slate-50 rounded-2xl">
                    <div>
                      <p className="font-semibold text-slate-700 text-sm">{c.name}</p>
                      <p className="text-xs text-slate-400 mt-0.5">{c.sent_count}/{c.total_contacts} sent · {c.replied_count || 0} replies{c.client_name ? ` · ${c.client_name}` : ''}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <StatusBadge status={c.status} />
                      <p className="text-xs text-slate-400">{new Date(c.scheduled_at).toLocaleString()}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
