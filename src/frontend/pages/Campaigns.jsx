import React, { useState, useEffect, useCallback } from 'react'
import { Plus, Play, Pause, Square, Trash2, BarChart2, RefreshCw, MessageCircle, Megaphone, X, Download, CheckCheck, Eye, Image, MessageSquare, Link, Phone, Smartphone, Wifi, Pencil, Copy } from 'lucide-react'
import { api, API_URL, useSSE, authHeaders, mediaUrl } from '../App'
import { META_API } from '../features'
import { localInputToUtcIso, utcIsoToLocalInput } from '../utils/datetime'

const BTN_ICON = { QUICK_REPLY: MessageSquare, URL: Link, PHONE: Phone }

const MESSAGE_TYPES = ['MARKETING', 'UTILITY', 'AUTHENTICATION', 'SERVICE']

// Shows whether the campaign sends via a connected device or Meta API
function MethodBadge({ deviceId }) {
  if (!META_API) return null
  if (deviceId) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100">
        <Smartphone size={9} />Device
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-100">
      <Wifi size={9} />Meta API
    </span>
  )
}

const TYPE_COLOR = {
  MARKETING:      'bg-purple-100 text-purple-700',
  UTILITY:        'bg-blue-100 text-blue-700',
  AUTHENTICATION: 'bg-amber-100 text-amber-700',
  SERVICE:        'bg-emerald-100 text-emerald-700',
}

const WAIT_REASON = {
  break:       'Taking a break',
  hours:       'Outside sending hours',
  daily_limit: 'Daily limit reached',
  offline:     'Phone offline',
  no_device:   'No phone. Link one in Devices',
  restart:     'Restarting',
  failures:    'Too many failures. Check your phone, then resume',
}

function WaitNote({ reason, resumeAt }) {
  if (!WAIT_REASON[reason]) return null
  return (
    <p className="text-[10px] text-amber-600 leading-tight">
      {WAIT_REASON[reason]}
      {resumeAt && <><br />continues {new Date(resumeAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</>}
    </p>
  )
}

function TypeBadge({ type }) {
  const t = (type || 'MARKETING').toUpperCase()
  return <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${TYPE_COLOR[t] || 'bg-slate-100 text-slate-500'}`}>{t}</span>
}

function StatusBadge({ status }) {
  const m = { running: 'badge-green', completed: 'badge-blue', paused: 'badge-amber', draft: 'badge-gray', cancelled: 'badge-red', failed: 'badge-red' }
  return <span className={m[status] || 'badge-gray'}>{status}</span>
}

function CampaignForm({ onSave, onCancel, initial }) {
  const [devices, setDevices]     = useState([])
  const [templates, setTemplates] = useState([])
  const [groups, setGroups]       = useState([])
  const [clients, setClients]     = useState([])
  const [form, setForm]           = useState(initial || { name: '', template_id: '', device_id: '', contact_group: '', scheduled_at: '', client_id: '', campaign_type: 'MARKETING' })
  const [saving, setSaving]       = useState(false)
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const selTemplate = templates.find((t) => String(t.id) === String(form.template_id)) || null
  const tplButtons  = (() => { try { return selTemplate?.buttons_json ? JSON.parse(selTemplate.buttons_json) : [] } catch { return [] } })()

  useEffect(() => {
    Promise.all([api('/api/devices'), api('/api/templates'), api('/api/contacts/groups'), api('/api/clients')])
      .then(([d, t, g, cl]) => {
        setDevices(d.filter((x) => x.currentStatus === 'connected'))
        setTemplates(t)
        setGroups(g)
        setClients(cl)
      }).catch(console.error)
  }, [])

  async function handleSubmit(e) {
    e.preventDefault()
    setSaving(true)
    try { await onSave({ ...form, scheduled_at: localInputToUtcIso(form.scheduled_at) }) } finally { setSaving(false) }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Name */}
      <div>
        <label className="label">Campaign Name *</label>
        <input className="input" required value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Summer Sale 2025" />
      </div>

      {/* Template + Device side by side */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="label">Template *</label>
          <select className="input" required value={form.template_id} onChange={(e) => set('template_id', e.target.value)}>
            <option value="">Select template…</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.media_path ? ' 🖼' : ''}{t.buttons_json ? ' 🔘' : ''}</option>)}
          </select>
          {selTemplate && (
            <div className="mt-2 bg-[#E5DDD5] rounded-xl p-3 fade-in">
              <div className="bg-white rounded-lg shadow-sm overflow-hidden">
                {selTemplate.media_path && selTemplate.media_type === 'image' && (
                  <img
                    src={mediaUrl(selTemplate.media_path)}
                    alt="template image"
                    className="w-full h-32 object-cover"
                    onError={(e) => {
                      e.target.style.display = 'none'
                      e.target.nextSibling && (e.target.nextSibling.style.display = 'flex')
                    }}
                  />
                )}
                {selTemplate.media_path && selTemplate.media_type === 'image' && (
                  <div className="h-16 bg-slate-100 items-center justify-center gap-2 hidden">
                    <Image size={14} className="text-slate-400" />
                    <span className="text-[11px] text-slate-400">Image not found</span>
                  </div>
                )}
                <div className="p-2.5">
                  <p className="text-xs text-slate-700 whitespace-pre-wrap line-clamp-3 leading-relaxed">{selTemplate.message_text}</p>
                </div>
                {tplButtons.length > 0 && (
                  <div className="border-t border-slate-100">
                    {tplButtons.map((b, i) => {
                      const Icon = BTN_ICON[b.type] || MessageSquare
                      return (
                        <div key={i} className={`flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-[#00a884] ${i > 0 ? 'border-t border-slate-100' : ''}`}>
                          <Icon size={11} />{b.text}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        <div>
          <label className="label">Device *</label>
          <select className="input" required value={form.device_id} onChange={(e) => set('device_id', e.target.value)}>
            <option value="">Select device…</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
      </div>

      {/* Group + Client */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="label">Contact Group</label>
          <select className="input" value={form.contact_group} onChange={(e) => set('contact_group', e.target.value)}>
            <option value="">All subscribed contacts</option>
            {groups.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </div>
        {clients.length > 0 && (
          <div>
            <label className="label">Client (optional)</label>
            <select className="input" value={form.client_id} onChange={(e) => set('client_id', e.target.value)}>
              <option value="">No client</option>
              {clients.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* Campaign type (Meta billing category) */}
      {META_API && (
      <div>
        <label className="label">Message Type</label>
        <div className="grid grid-cols-4 gap-2">
          {MESSAGE_TYPES.map((type) => (
            <button
              key={type} type="button"
              onClick={() => set('campaign_type', type)}
              className={`p-3 rounded-xl border text-left transition-all ${
                form.campaign_type === type
                  ? 'border-[#25D366] bg-[#25D366]/5 ring-2 ring-[#25D366]/20'
                  : 'border-slate-200 hover:border-slate-300 bg-white'
              }`}
            >
              <p className="text-xs font-bold text-slate-700">{type}</p>
            </button>
          ))}
        </div>
      </div>
      )}

      {/* Schedule */}
      <div>
        <label className="label">Schedule (optional — leave empty to start manually)</label>
        <input className="input" type="datetime-local" value={form.scheduled_at} onChange={(e) => set('scheduled_at', e.target.value)} />
      </div>

      <div className="flex gap-2 pt-1 border-t border-slate-100">
        <button type="submit" disabled={saving} className="btn-primary flex-1">{saving ? 'Saving…' : initial ? 'Save Changes' : 'Create Campaign'}</button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  )
}

export default function Campaigns() {
  const [campaigns, setCampaigns]       = useState([])
  const [clients, setClients]           = useState([])
  const [loading, setLoading]           = useState(true)
  const [showForm, setShowForm]         = useState(false)
  const [editCampaign, setEditCampaign] = useState(null)
  const [detail, setDetail]             = useState(null)
  const [detailReplies, setDetailReplies] = useState([])
  const [filterClient, setFilterClient] = useState('')
  const { subscribe }                   = useSSE()

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const params = filterClient ? `?client_id=${filterClient}` : ''
    Promise.all([api(`/api/campaigns${params}`), api('/api/clients')])
      .then(([d, cl]) => { if (!cancelled) { setCampaigns(d); setClients(cl) } })
      .catch(console.error)
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [filterClient])

  useEffect(() => {
    const u1 = subscribe('campaign_status', (ev) =>
      setCampaigns((p) => p.map((c) => c.id === ev.campaignId ? { ...c, status: ev.status, pause_reason: ev.reason || null, limit_resume_at: ev.resumeAt || null } : c)))
    const u2 = subscribe('message_sent', (ev) =>
      setCampaigns((p) => p.map((c) => {
        if (c.id !== ev.campaignId) return c
        const isFail = ['failed', 'invalid', 'not_whatsapp', 'cancelled'].includes(ev.status)
        return { ...c, pause_reason: null, limit_resume_at: null, sent_count: ev.status === 'sent' ? c.sent_count + 1 : c.sent_count, failed_count: isFail ? c.failed_count + 1 : c.failed_count }
      })))
    const u3 = subscribe('campaign_reply', (ev) =>
      setCampaigns((p) => p.map((c) => c.id === ev.campaignId ? { ...c, replied_count: (c.replied_count || 0) + 1 } : c)))
    return () => { u1(); u2(); u3() }
  }, []) // eslint-disable-line

  const load = useCallback(() => {
    setLoading(true)
    const params = filterClient ? `?client_id=${filterClient}` : ''
    Promise.all([api(`/api/campaigns${params}`), api('/api/clients')])
      .then(([d, cl]) => { setCampaigns(d); setClients(cl) })
      .catch(console.error)
      .finally(() => setLoading(false))
  }, [filterClient])

  async function handleCreate(form) {
    const c = await api('/api/campaigns', { method: 'POST', body: JSON.stringify(form) })
    setCampaigns((p) => [c, ...p])
    setShowForm(false)
  }

  async function handleUpdate(form) {
    const updated = await api(`/api/campaigns/${editCampaign.id}`, { method: 'PUT', body: JSON.stringify(form) })
    setCampaigns((p) => p.map((c) => c.id === editCampaign.id ? { ...c, ...updated } : c))
    setEditCampaign(null)
  }

  async function handleDuplicate(c) {
    const payload = {
      name:           `${c.name} (Copy)`,
      template_id:    c.template_id,
      device_id:      c.device_id || '',
      contact_group:  c.contact_group || '',
      scheduled_at:   '',
      client_id:      c.client_id || '',
      campaign_type:  c.campaign_type || 'MARKETING',
    }
    try {
      const newC = await api('/api/campaigns', { method: 'POST', body: JSON.stringify(payload) })
      setCampaigns((p) => [newC, ...p])
    } catch (e) { alert('Duplicate failed: ' + e.message) }
  }

  async function action(id, act) {
    // Confirm before irreversible cancellation
    if (act === 'cancel') {
      const c = campaigns.find((x) => x.id === id)
      if (['running', 'paused'].includes(c?.status)) {
        if (!confirm(`Cancel campaign "${c.name}"? All pending messages will be stopped and this cannot be undone.`)) return
      }
    }
    const statusMap = { start: 'running', resume: 'running', pause: 'paused', cancel: 'cancelled' }
    // Optimistic update — show change immediately before server confirms
    if (statusMap[act]) setCampaigns((p) => p.map((c) => c.id === id ? { ...c, status: statusMap[act] } : c))
    try {
      await api(`/api/campaigns/${id}/${act}`, { method: 'POST' })
    } catch (e) {
      // Revert optimistic update on error
      load()
      alert('Error: ' + e.message)
    }
  }

  async function handleDelete(id) {
    if (!confirm('Delete this campaign and all its messages?')) return
    try {
      await api(`/api/campaigns/${id}`, { method: 'DELETE' })
      setCampaigns((p) => p.filter((c) => c.id !== id))
      if (detail?.id === id) setDetail(null)
    } catch (e) { alert('Delete failed: ' + e.message) }
  }

  async function openDetail(c) {
    setDetail(c)
    setDetailReplies([])
    try {
      const r = await api(`/api/reports/campaign/${c.id}`)
      setDetailReplies(r.replies || [])
      const replyCount = r.stats.replies || 0
      setCampaigns((p) => p.map((x) => x.id === c.id ? { ...x, replied_count: replyCount } : x))
      setDetail((prev) => prev ? { ...prev, replied_count: replyCount } : prev)
    } catch {}
  }

  return (
    <div className="space-y-5 fade-in">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Campaigns</h1>
          <p className="page-subtitle">{campaigns.length} total</p>
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          {clients.length > 0 && (
            <select className="input w-40" value={filterClient} onChange={(e) => setFilterClient(e.target.value)}>
              <option value="">All Clients</option>
              {clients.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
            </select>
          )}
          <button onClick={load} className="btn-secondary"><RefreshCw size={14} />Refresh</button>
          <button onClick={() => setShowForm(true)} className="btn-primary"><Plus size={14} />New Campaign</button>
        </div>
      </div>

      {/* Create form modal */}
      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal-box max-w-2xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-6 border-b border-slate-100">
              <h3 className="font-bold text-slate-900 text-lg">New Campaign</h3>
              <button onClick={() => setShowForm(false)} className="p-2 hover:bg-slate-100 rounded-xl text-slate-400"><X size={16} /></button>
            </div>
            <div className="p-6">
              <CampaignForm onSave={handleCreate} onCancel={() => setShowForm(false)} />
            </div>
          </div>
        </div>
      )}

      {/* Edit form modal */}
      {editCampaign && (
        <div className="modal-backdrop" onClick={() => setEditCampaign(null)}>
          <div className="modal-box max-w-2xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-6 border-b border-slate-100">
              <h3 className="font-bold text-slate-900 text-lg">Edit Campaign</h3>
              <button onClick={() => setEditCampaign(null)} className="p-2 hover:bg-slate-100 rounded-xl text-slate-400"><X size={16} /></button>
            </div>
            <div className="p-6">
              <CampaignForm
                initial={{
                  name:          editCampaign.name,
                  template_id:   String(editCampaign.template_id || ''),
                  device_id:     String(editCampaign.device_id || ''),
                  contact_group: editCampaign.contact_group || '',
                  scheduled_at:  utcIsoToLocalInput(editCampaign.scheduled_at),
                  client_id:     String(editCampaign.client_id || ''),
                  campaign_type: editCampaign.campaign_type || 'MARKETING',
                }}
                onSave={handleUpdate}
                onCancel={() => setEditCampaign(null)}
              />
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-48"><div className="spinner" /></div>
      ) : campaigns.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mb-4">
              <Megaphone size={28} className="text-slate-300" />
            </div>
            <p className="text-slate-600 font-semibold mb-1">No campaigns yet</p>
            <p className="text-slate-400 text-sm mb-5">Create your first campaign to start sending bulk messages.</p>
            <button onClick={() => setShowForm(true)} className="btn-primary"><Plus size={14} />Create Campaign</button>
          </div>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/50">
                  <th className="table-header text-left">Campaign</th>
                  <th className="table-header text-left">Progress</th>
                  <th className="table-header text-center">Status</th>
                  <th className="table-header text-left">Actions</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => {
                  const pct  = c.total_contacts ? Math.round((c.sent_count / c.total_contacts) * 100) : 0
                  return (
                    <tr key={c.id} className="table-row">
                      {/* Campaign info */}
                      <td className="table-cell">
                        <p className="font-semibold text-slate-800 leading-tight">{c.name}</p>
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <MethodBadge deviceId={c.device_id} />
                          {c.client_name && <span className="badge-blue">{c.client_name}</span>}
                          {c.template_name && <span className="text-[10px] text-slate-400">{c.template_name}</span>}
                        </div>
                      </td>

                      {/* Progress */}
                      <td className="table-cell">
                        {c.total_contacts ? (
                          <div className="space-y-1 min-w-32">
                            <div className="flex justify-between text-xs text-slate-500">
                              <span>{c.sent_count} / {c.total_contacts}</span>
                              <span className="font-bold">{pct}%</span>
                            </div>
                            <div className="progress-track">
                              <div className="progress-fill" style={{ width: `${pct}%` }} />
                            </div>
                            {c.failed_count > 0 && <p className="text-[10px] text-red-400">{c.failed_count} failed</p>}
                          </div>
                        ) : <span className="text-slate-300 text-xs">—</span>}
                      </td>

                      {/* Status */}
                      <td className="table-cell text-center">
                        <div className="space-y-1">
                          <StatusBadge status={c.status} />
                          {['running', 'paused'].includes(c.status) && <WaitNote reason={c.pause_reason} resumeAt={c.limit_resume_at} />}
                          {(c.replied_count || 0) > 0 && (
                            <div className="flex items-center justify-center gap-1 text-[10px] text-blue-500 font-semibold">
                              <MessageCircle size={10} />{c.replied_count} repl.
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="table-cell">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {c.status === 'draft' && (
                            <button onClick={() => action(c.id, 'start')} className="btn-primary text-xs px-2.5 py-1">
                              <Play size={11} />Start
                            </button>
                          )}
                          {c.status === 'running' && (
                            <button onClick={() => action(c.id, 'pause')} className="btn-secondary text-xs px-2.5 py-1 text-amber-600 border-amber-200 hover:bg-amber-50">
                              <Pause size={11} />Pause
                            </button>
                          )}
                          {c.status === 'paused' && (
                            <button onClick={() => action(c.id, 'resume')} className="btn-primary text-xs px-2.5 py-1">
                              <Play size={11} />Resume
                            </button>
                          )}
                          {['running', 'paused'].includes(c.status) && (
                            <button onClick={() => action(c.id, 'cancel')} className="btn-secondary text-xs px-2.5 py-1 text-red-500 border-red-100 hover:bg-red-50">
                              <Square size={11} />Stop
                            </button>
                          )}
                          <button onClick={() => openDetail(c)} className="btn-secondary text-xs px-2.5 py-1" title="View report">
                            <BarChart2 size={11} />Report
                          </button>
                          {c.status === 'draft' && (
                            <button onClick={() => setEditCampaign(c)} className="p-1.5 text-slate-400 hover:bg-blue-50 hover:text-blue-500 rounded-lg transition-colors" title="Edit">
                              <Pencil size={13} />
                            </button>
                          )}
                          <button onClick={() => handleDuplicate(c)} className="p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 rounded-lg transition-colors" title="Duplicate">
                            <Copy size={13} />
                          </button>
                          <button onClick={() => handleDelete(c.id)} className="p-1.5 text-slate-300 hover:bg-red-50 hover:text-red-400 rounded-lg transition-colors" title="Delete">
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detail modal */}
      {detail && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <div className="modal-box max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between p-6 border-b border-slate-100">
              <div>
                <h3 className="font-bold text-slate-900 text-lg leading-tight">{detail.name}</h3>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <MethodBadge deviceId={detail.device_id} campaignType={detail.campaign_type} />
                  {META_API && <TypeBadge type={detail.campaign_type} />}
                  {detail.client_name && <span className="text-xs text-slate-400">{detail.client_name}</span>}
                  {detail.device_name && (
                    <span className="flex items-center gap-1 text-xs text-slate-400">
                      <Smartphone size={10} />{detail.device_name}
                    </span>
                  )}
                </div>
              </div>
              <button onClick={() => setDetail(null)} className="p-2 hover:bg-slate-100 rounded-xl text-slate-400"><X size={16} /></button>
            </div>

            <div className="p-6 space-y-5">
              {/* Stats grid */}
              <div className="grid grid-cols-4 gap-3">
                {[
                  ['Total', detail.total_contacts, 'text-slate-700'],
                  ['Sent',  detail.sent_count,     'text-emerald-600'],
                  ['Failed',detail.failed_count,   'text-red-500'],
                  ['Replies',detail.replied_count || 0, 'text-blue-600'],
                ].map(([l, v, cl]) => (
                  <div key={l} className="text-center p-4 bg-slate-50 rounded-2xl">
                    <p className={`text-3xl font-extrabold ${cl} tabular-nums`}>{v}</p>
                    <p className="text-xs text-slate-400 font-semibold mt-1 uppercase tracking-wide">{l}</p>
                  </div>
                ))}
              </div>

              {/* Meta delivery stats */}
              {(detail.delivered_count > 0 || detail.read_count > 0) && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 bg-blue-50 rounded-2xl border border-blue-100 flex items-center gap-2">
                    <CheckCheck size={15} className="text-blue-500" />
                    <div>
                      <p className="text-xs text-blue-600 font-semibold">Delivered</p>
                      <p className="text-lg font-extrabold text-blue-700 tabular-nums">
                        {detail.delivered_count || 0}
                        {detail.sent_count > 0 && <span className="text-xs font-normal ml-1">({Math.round((detail.delivered_count / detail.sent_count) * 100)}%)</span>}
                      </p>
                    </div>
                  </div>
                  <div className="p-3 bg-purple-50 rounded-2xl border border-purple-100 flex items-center gap-2">
                    <Eye size={15} className="text-purple-500" />
                    <div>
                      <p className="text-xs text-purple-600 font-semibold">Read</p>
                      <p className="text-lg font-extrabold text-purple-700 tabular-nums">
                        {detail.read_count || 0}
                        {detail.delivered_count > 0 && <span className="text-xs font-normal ml-1">({Math.round((detail.read_count / detail.delivered_count) * 100)}%)</span>}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Reply rate */}
              {detail.sent_count > 0 && (
                <div className="flex gap-3">
                  <div className="flex-1 p-3.5 bg-emerald-50 rounded-2xl border border-emerald-100 flex items-center justify-between">
                    <span className="text-sm text-slate-600 font-medium">Reply Rate</span>
                    <span className="font-extrabold text-emerald-700 text-lg">
                      {Math.round(((detail.replied_count || 0) / detail.sent_count) * 100)}%
                    </span>
                  </div>
                </div>
              )}

              {/* Recent replies */}
              {detailReplies.length > 0 && (
                <div>
                  <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">Recent Replies</h4>
                  <div className="space-y-2 max-h-40 overflow-y-auto">
                    {detailReplies.slice(0, 10).map((r) => (
                      <div key={r.id} className="flex gap-2.5 p-2.5 bg-slate-50 rounded-xl text-xs">
                        <span className="font-mono text-slate-600 font-semibold">{r.from_number}</span>
                        <span className="text-slate-500 flex-1 truncate">{r.message_text || '(media)'}</span>
                        <span className="text-slate-400 shrink-0">{new Date(r.received_at).toLocaleTimeString()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <button
                onClick={async () => {
                  const res = await fetch(`${API_URL}/api/reports/export/${detail.id}`, { headers: authHeaders() })
                  const blob = await res.blob()
                  const a = document.createElement('a'); a.href = URL.createObjectURL(blob)
                  a.download = `campaign-${detail.id}.csv`; a.click()
                }}
                className="btn-secondary w-full justify-center"
              >
                <Download size={14} />Download CSV Report
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
