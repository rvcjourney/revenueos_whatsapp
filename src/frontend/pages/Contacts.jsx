import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Plus, Upload, Download, Search, Trash2, UserMinus, RefreshCw, ClipboardList, Users, AlertTriangle, FileSpreadsheet, X, Check } from 'lucide-react'
import { api, API_URL, authHeaders, downloadFile } from '../App'
import * as XLSX from 'xlsx'

function ContactForm({ onSave, onCancel, initial = {}, clients = [] }) {
  const [form, setForm] = useState({ name: '', phone_number: '', email: '', group_tag: '', client_id: '', city: '', custom: '', ...initial })
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  const [saving, setSaving] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    setSaving(true)
    try { await onSave(form) } finally { setSaving(false) }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div><label className="label">Name</label><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} /></div>
        <div><label className="label">Phone Number *</label><input className="input" required value={form.phone_number} onChange={(e) => set('phone_number', e.target.value)} placeholder="919876543210" /></div>
        <div><label className="label">Email</label><input className="input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></div>
        <div><label className="label">Group Tag</label><input className="input" value={form.group_tag} onChange={(e) => set('group_tag', e.target.value)} placeholder="e.g. leads, customers" /></div>
        <div><label className="label">City</label><input className="input" value={form.city || ''} onChange={(e) => set('city', e.target.value)} placeholder="used by {city}" /></div>
        <div><label className="label">Custom</label><input className="input" value={form.custom || ''} onChange={(e) => set('custom', e.target.value)} placeholder="used by {custom}" /></div>
        {clients.length > 0 && (
          <div className="col-span-2">
            <label className="label">Client (optional)</label>
            <select className="input" value={form.client_id || ''} onChange={(e) => set('client_id', e.target.value)}>
              <option value="">No client</option>
              {clients.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
            </select>
          </div>
        )}
      </div>
      <div className="flex gap-2 pt-1">
        <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Saving…' : initial.id ? 'Update' : 'Add Contact'}</button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  )
}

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

function applyCountryCode(phone, code) {
  if (!code) return phone
  // A 10-digit local number can start with the same digits as the code (9187654321)
  return phone.startsWith(code) && phone.length > 10 ? phone : code + phone
}

function parseLine(raw) {
  const line = raw.trim()
  if (!line) return null
  // No letters → entire line is a phone number (handles +91 9876543210 etc.)
  if (!/[a-zA-Z]/.test(line)) {
    const phone = line.replace(/\D/g, '')
    return phone.length >= 7 ? { name: '', phone } : null
  }
  // Has letters → split on whitespace, find the first token with 7+ digits
  const tokens = line.split(/\s+/)
  const phoneIdx = tokens.findIndex((t) => t.replace(/\D/g, '').length >= 7)
  if (phoneIdx === -1) return null
  const phone = tokens[phoneIdx].replace(/\D/g, '')
  const name = tokens
    .filter((_, i) => i !== phoneIdx)
    .join(' ')
    .replace(/^[,;]+|[,;]+$/g, '')
    .trim()
  return { name, phone }
}

function BulkPastePanel({ clients, onDone }) {
  const [text, setText] = useState('')
  const [countryCode, setCountryCode] = useState('91')
  const [groupTag, setGroupTag] = useState('')
  const [clientId, setClientId] = useState('')
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState(null)

  const rawEntries = text.split('\n').map(parseLine).filter(Boolean)
  const entries = rawEntries.map((e) => ({ ...e, phone: applyCountryCode(e.phone, countryCode) }))
  const withName = entries.filter((e) => e.name).length

  async function handleSubmit() {
    if (!entries.length) return
    setSaving(true)
    setResult(null)
    try {
      const r = await api('/api/contacts/bulk-add', {
        method: 'POST',
        body: JSON.stringify({ entries, group_tag: groupTag, client_id: clientId || null }),
      })
      setResult(r)
      setText('')
      onDone()
    } catch (e) { alert('Failed: ' + e.message) }
    finally { setSaving(false) }
  }

  return (
    <div className="card p-6 fade-in space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-slate-800">Paste Contacts</h3>
        {entries.length > 0 && (
          <span className="badge-green">
            {entries.length} detected{withName > 0 ? ` · ${withName} with name` : ''}
          </span>
        )}
      </div>

      {/* Country code picker */}
      <div>
        <label className="label">Country Code <span className="text-slate-400 font-normal">(auto-prepended to numbers without it)</span></label>
        <div className="flex gap-2">
          <select className="input flex-1" value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
            {COUNTRY_CODES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </select>
          <input
            className="input w-28 font-mono"
            placeholder="Custom…"
            value={countryCode}
            onChange={(e) => setCountryCode(e.target.value.replace(/\D/g, ''))}
          />
        </div>
        {countryCode && (
          <p className="text-xs text-emerald-600 mt-1.5">
            Numbers without +{countryCode} will automatically get it added before saving.
          </p>
        )}
      </div>

      <textarea
        className="input resize-none font-mono text-xs"
        rows={7}
        placeholder={`One contact per line — paste numbers without country code:\n\n9876543210\nJohn Doe 9876543211\nRam Kumar 9876543212`}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />

      {entries.length > 0 && (
        <div className="bg-slate-50 rounded-xl p-3 max-h-36 overflow-y-auto space-y-1">
          <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-1.5">Preview — numbers after country code applied</p>
          {entries.slice(0, 8).map((e, i) => (
            <div key={i} className="flex items-center gap-2 text-xs">
              <span className="font-mono text-slate-600 w-40 truncate">{e.phone}</span>
              <span className="text-slate-500">{e.name || <span className="italic text-slate-300">no name</span>}</span>
            </div>
          ))}
          {entries.length > 8 && (
            <p className="text-xs text-slate-400 pt-1">…and {entries.length - 8} more</p>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">Group Tag (optional)</label>
          <input className="input" value={groupTag} onChange={(e) => setGroupTag(e.target.value)} placeholder="e.g. leads" />
        </div>
        {clients.length > 0 && (
          <div>
            <label className="label">Client (optional)</label>
            <select className="input" value={clientId} onChange={(e) => setClientId(e.target.value)}>
              <option value="">No client</option>
              {clients.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
            </select>
          </div>
        )}
      </div>

      {result && (
        <div className="alert-success">
          <span>Added <strong>{result.added}</strong> contacts · Updated <strong>{result.updated}</strong> · Skipped <strong>{result.skipped}</strong> (invalid)</span>
        </div>
      )}
      <div className="flex gap-2">
        <button onClick={handleSubmit} disabled={saving || !entries.length} className="btn-primary flex-1">
          {saving ? <><span className="spinner-sm" />Adding…</> : `Add ${entries.length || ''} Contacts`}
        </button>
        <button onClick={onDone} className="btn-secondary">Cancel</button>
      </div>
    </div>
  )
}

export default function Contacts() {
  const PAGE_SIZE = 100
  const [contacts, setContacts] = useState([])
  const [totalContacts, setTotalContacts] = useState(0)
  const [page, setPage] = useState(0)
  const [groups, setGroups] = useState([])
  const [clients, setClients] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filterGroup, setFilterGroup] = useState('')
  const [filterSub, setFilterSub] = useState('')
  const [filterClient, setFilterClient] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [showPaste, setShowPaste] = useState(false)
  const [editing, setEditing] = useState(null)
  const [selected, setSelected] = useState(new Set())
  const [excelPreview, setExcelPreview] = useState(null) // { rows, importing, done }
  const excelRef = useRef(null)

  const load = useCallback(async (pg) => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (search) params.set('search', search)
      if (filterGroup) params.set('group', filterGroup)
      if (filterSub !== '') params.set('subscribed', filterSub)
      if (filterClient) params.set('client_id', filterClient)
      params.set('limit', PAGE_SIZE)
      params.set('offset', (pg ?? 0) * PAGE_SIZE)
      const [result, g, cl] = await Promise.all([
        api(`/api/contacts?${params}`),
        api('/api/contacts/groups'),
        api('/api/clients'),
      ])
      setContacts(result.contacts || result)
      setTotalContacts(result.total ?? (result.contacts?.length ?? 0))
      setGroups(g)
      setClients(cl)
    } catch (e) { console.error(e) }
    finally { setLoading(false) }
  }, [search, filterGroup, filterSub, filterClient])

  useEffect(() => {
    setPage(0)
    setSelected(new Set())
    load(0)
  }, [search, filterGroup, filterSub, filterClient]) // eslint-disable-line

  useEffect(() => { load(page) }, [page]) // eslint-disable-line

  async function handleSave(form) {
    try {
      if (form.id) {
        const updated = await api(`/api/contacts/${form.id}`, { method: 'PUT', body: JSON.stringify(form) })
        setContacts((p) => p.map((c) => (c.id === form.id ? updated : c)))
      } else {
        const created = await api('/api/contacts', { method: 'POST', body: JSON.stringify(form) })
        setContacts((p) => [created, ...p])
      }
      setShowForm(false)
      setEditing(null)
    } catch (e) { alert(e.message) }
  }

  async function handleDelete(id) {
    if (!confirm('Delete this contact?')) return
    try {
      await api(`/api/contacts/${id}`, { method: 'DELETE' })
      setContacts((p) => p.filter((c) => c.id !== id))
    } catch (e) { alert('Delete failed: ' + e.message) }
  }

  async function handleUnsubscribe(id) {
    try {
      await api(`/api/contacts/${id}/unsubscribe`, { method: 'POST' })
      setContacts((p) => p.map((c) => (c.id === id ? { ...c, is_subscribed: 0 } : c)))
    } catch (e) { alert('Error: ' + e.message) }
  }

  async function handleBulkDelete() {
    if (!selected.size || !confirm(`Delete ${selected.size} contact${selected.size !== 1 ? 's' : ''}?`)) return
    try {
      await api('/api/contacts/bulk-delete', { method: 'POST', body: JSON.stringify({ ids: [...selected] }) })
      setContacts((p) => p.filter((c) => !selected.has(c.id)))
      setSelected(new Set())
    } catch (e) { alert('Delete failed: ' + e.message) }
  }

  async function handleImport(e) {
    const file = e.target.files[0]
    if (!file) return
    const fd = new FormData()
    fd.append('file', file)
    try {
      const r = await fetch(`${API_URL}/api/contacts/import`, { method: 'POST', body: fd, headers: authHeaders() })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`)
      alert(`Added: ${d.imported}, Updated: ${d.updated}, Skipped: ${d.skipped}`)
      load()
    } catch (err) { alert('Import failed: ' + err.message) }
    e.target.value = ''
  }

  function handleExcelFile(e) {
    const file = e.target.files[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const wb = XLSX.read(ev.target.result, { type: 'array' })
      const ws = wb.Sheets[wb.SheetNames[0]]
      const raw = XLSX.utils.sheet_to_json(ws, { defval: '' })
      // Auto-detect columns: name, phone, email, group
      const rows = raw.map((r) => {
        const keys = Object.keys(r).map((k) => k.toLowerCase().trim())
        const get = (aliases) => {
          const key = Object.keys(r).find((k) => aliases.includes(k.toLowerCase().trim()))
          return key ? String(r[key]).trim() : ''
        }
        return {
          name:   get(['name', 'full name', 'fullname', 'contact name', 'customer name']),
          phone:  get(['phone', 'mobile', 'number', 'phone number', 'mobile number', 'phone_number', 'whatsapp', 'contact']),
          email:  get(['email', 'email address', 'mail']),
          group:  get(['group', 'tag', 'group tag', 'group_tag', 'category']),
          city:   get(['city', 'town', 'location']),
          custom: get(['custom', 'custom field', 'note', 'notes']),
        }
      }).filter((r) => r.phone)
      setExcelPreview({ rows, importing: false, done: false, imported: 0, skipped: 0 })
    }
    reader.readAsArrayBuffer(file)
    e.target.value = ''
  }

  async function handleExcelImport() {
    if (!excelPreview?.rows?.length) return
    setExcelPreview((p) => ({ ...p, importing: true }))
    try {
      const entries = excelPreview.rows.map((r) => ({ name: r.name, phone: r.phone, email: r.email, group_tag: r.group, city: r.city, custom: r.custom }))
      const res = await api('/api/contacts/bulk-add', { method: 'POST', body: JSON.stringify({ entries }) })
      setExcelPreview((p) => ({ ...p, importing: false, done: true, imported: res.added, updated: res.updated, skipped: res.skipped }))
      load()
    } catch (err) {
      alert('Import failed: ' + err.message)
      setExcelPreview((p) => ({ ...p, importing: false }))
    }
  }

  function toggleSelect(id) {
    setSelected((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })
  }

  const allVisibleSelected = contacts.length > 0 && contacts.every((c) => selected.has(c.id))

  function toggleAll() {
    if (allVisibleSelected) {
      setSelected((p) => { const n = new Set(p); contacts.forEach((c) => n.delete(c.id)); return n })
    } else {
      setSelected((p) => { const n = new Set(p); contacts.forEach((c) => n.add(c.id)); return n })
    }
  }

  return (
    <div className="space-y-5 fade-in">
      <div className="page-header">
        <div>
          <h1 className="page-title">Contacts</h1>
          <p className="page-subtitle">{totalContacts} contacts{totalContacts > PAGE_SIZE ? ` · page ${page + 1} of ${Math.ceil(totalContacts / PAGE_SIZE)}` : ''}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button
            className="btn-secondary"
            onClick={() => downloadFile('/api/contacts/export', 'contacts.csv').catch((e) => alert('Export failed: ' + e.message))}
          >
            <Download size={14} />Export
          </button>
          <label className="btn-secondary cursor-pointer">
            <Upload size={14} />Import CSV
            <input type="file" accept=".csv" className="hidden" onChange={handleImport} />
          </label>
          <label className="btn-secondary cursor-pointer">
            <FileSpreadsheet size={14} />Import Excel
            <input ref={excelRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleExcelFile} />
          </label>
          <button
            onClick={() => { setShowPaste((v) => !v); setShowForm(false); setEditing(null); setExcelPreview(null) }}
            className={showPaste ? 'btn-primary' : 'btn-secondary'}
          >
            <ClipboardList size={14} />Paste Numbers
          </button>
          <button onClick={() => { setEditing(null); setShowForm(true); setShowPaste(false); setExcelPreview(null) }} className="btn-primary">
            <Plus size={14} />Add Contact
          </button>
        </div>
      </div>

      {(showForm || editing) && (
        <div className="card p-6 fade-in">
          <h3 className="font-bold text-slate-800 mb-5">{editing ? 'Edit Contact' : 'Add Contact'}</h3>
          <ContactForm initial={editing || {}} onSave={handleSave} onCancel={() => { setShowForm(false); setEditing(null) }} clients={clients} />
        </div>
      )}

      {showPaste && (
        <BulkPastePanel clients={clients} onDone={() => { setShowPaste(false); load() }} />
      )}

      {/* Excel Import Preview */}
      {excelPreview && (
        <div className="card p-5 fade-in space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileSpreadsheet size={16} className="text-emerald-600" />
              <span className="font-bold text-slate-800">Excel Import Preview</span>
              <span className="badge-green">{excelPreview.rows.length} rows found</span>
            </div>
            <button onClick={() => setExcelPreview(null)} className="text-slate-400 hover:text-slate-600"><X size={15} /></button>
          </div>

          {excelPreview.done ? (
            <div className="flex items-center gap-3 p-4 bg-emerald-50 rounded-xl border border-emerald-100">
              <Check size={18} className="text-emerald-600" />
              <div>
                <p className="font-semibold text-emerald-800">Import Complete!</p>
                <p className="text-sm text-emerald-600">Added: {excelPreview.imported} · Updated: {excelPreview.updated} · Skipped (invalid): {excelPreview.skipped}</p>
              </div>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-xl border border-slate-100">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-100">
                    <tr>
                      {['Name', 'Phone', 'Email', 'Group', 'City', 'Custom'].map((h) => (
                        <th key={h} className="text-left px-3 py-2 text-xs font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {excelPreview.rows.slice(0, 8).map((r, i) => (
                      <tr key={i} className="border-b border-slate-50 last:border-0">
                        <td className="px-3 py-2 text-slate-700">{r.name || <span className="text-slate-300">—</span>}</td>
                        <td className="px-3 py-2 font-mono text-slate-700">{r.phone}</td>
                        <td className="px-3 py-2 text-slate-500">{r.email || <span className="text-slate-300">—</span>}</td>
                        <td className="px-3 py-2 text-slate-500">{r.group || <span className="text-slate-300">—</span>}</td>
                        <td className="px-3 py-2 text-slate-500">{r.city || <span className="text-slate-300">—</span>}</td>
                        <td className="px-3 py-2 text-slate-500">{r.custom || <span className="text-slate-300">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {excelPreview.rows.length > 8 && (
                  <p className="text-xs text-slate-400 text-center py-2">…and {excelPreview.rows.length - 8} more rows</p>
                )}
              </div>
              <p className="text-xs text-slate-400">Columns auto-detected from your Excel headers. Existing numbers are updated, not duplicated.</p>
              <div className="flex gap-2">
                <button onClick={handleExcelImport} disabled={excelPreview.importing} className="btn-primary">
                  {excelPreview.importing
                    ? <><span className="spinner-sm" />Importing…</>
                    : <><Upload size={14} />Import {excelPreview.rows.length} Contacts</>}
                </button>
                <button onClick={() => setExcelPreview(null)} className="btn-secondary">Cancel</button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Filters */}
      <div className="space-y-2">
        <div className="relative">
          <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" placeholder="Search name or phone…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          <select style={{ width: 150 }} className="input" value={filterGroup} onChange={(e) => setFilterGroup(e.target.value)}>
            <option value="">All Groups</option>
            {groups.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
          <select style={{ width: 150 }} className="input" value={filterSub} onChange={(e) => setFilterSub(e.target.value)}>
            <option value="">All Status</option>
            <option value="1">Subscribed</option>
            <option value="0">Unsubscribed</option>
          </select>
          {clients.length > 0 && (
            <select style={{ width: 150 }} className="input" value={filterClient} onChange={(e) => setFilterClient(e.target.value)}>
              <option value="">All Clients</option>
              {clients.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
            </select>
          )}
          <button onClick={load} className="btn-secondary"><RefreshCw size={13} />Refresh</button>
          {selected.size > 0 && (
            <button onClick={handleBulkDelete} className="btn-danger">
              <Trash2 size={13} />Delete {selected.size}
            </button>
          )}
        </div>
      </div>

      {/* CSV format hint */}
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-400 bg-slate-50 rounded-xl px-4 py-2.5 border border-slate-100">
        <span>CSV format: <code className="font-mono text-slate-500">name, phone_number, email, group_tag, city, custom</code> (first row = header)</span>
        <span className="flex items-center gap-1">
          <AlertTriangle size={11} className="text-amber-400" />
          Number may be missing country code — WhatsApp requires it (e.g. <strong>91</strong>9876543210)
        </span>
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/50">
                <th className="px-4 py-3 w-10">
                  <input type="checkbox" className="rounded-lg w-4 h-4 accent-[#25D366]"
                    checked={allVisibleSelected} onChange={toggleAll} />
                </th>
                <th className="table-header text-left">Name</th>
                <th className="table-header text-left">Phone</th>
                <th className="table-header text-left">Email</th>
                <th className="table-header text-left">Group</th>
                <th className="table-header text-left">WhatsApp</th>
                <th className="table-header text-left">Status</th>
                <th className="table-header text-left">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="py-16 text-center text-slate-400">
                  <div className="spinner mx-auto mb-2" />Loading…
                </td></tr>
              ) : contacts.length === 0 ? (
                <tr><td colSpan={8} className="py-16 text-center">
                  <Users size={32} className="text-slate-200 mx-auto mb-2" />
                  <p className="text-slate-400 text-sm">No contacts found</p>
                </td></tr>
              ) : contacts.map((c) => (
                <tr key={c.id} className="table-row">
                  <td className="px-4 py-3">
                    <input type="checkbox" className="rounded w-4 h-4 accent-[#25D366]"
                      checked={selected.has(c.id)} onChange={() => toggleSelect(c.id)} />
                  </td>
                  <td className="table-cell font-semibold text-slate-800">{c.name || <span className="text-slate-300">—</span>}</td>
                  <td className="table-cell font-mono text-slate-600 text-xs">
                    <span className="flex items-center gap-1">
                      {c.phone_number}
                      {c.phone_number.replace(/\D/g, '').length < 11 && (
                        <span title="Number may be missing country code (e.g. add 91 for India, 1 for US)">
                          <AlertTriangle size={11} className="text-amber-400 flex-shrink-0" />
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="table-cell text-slate-500 max-w-32 truncate text-xs">{c.email || <span className="text-slate-300">—</span>}</td>
                  <td className="table-cell">
                    {c.group_tag ? <span className="badge-blue">{c.group_tag}</span> : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="table-cell">
                    {c.is_valid_whatsapp === 1 ? <span className="badge-green">Valid</span>
                      : c.is_valid_whatsapp === 0 ? <span className="badge-red">Invalid</span>
                      : <span className="badge-gray">Unknown</span>}
                  </td>
                  <td className="table-cell">
                    {c.is_subscribed ? <span className="badge-green">Active</span> : <span className="badge-red">Unsub</span>}
                  </td>
                  <td className="table-cell">
                    <div className="flex items-center gap-1">
                      <button onClick={() => { setEditing(c); setShowForm(false); setShowPaste(false) }}
                        className="btn-ghost text-xs px-2 py-1">Edit</button>
                      {c.is_subscribed ? (
                        <button onClick={() => handleUnsubscribe(c.id)} className="p-1.5 hover:bg-amber-50 rounded-lg text-amber-500 transition-colors" title="Unsubscribe">
                          <UserMinus size={13} />
                        </button>
                      ) : null}
                      <button onClick={() => handleDelete(c.id)} className="p-1.5 hover:bg-red-50 rounded-lg text-red-400 transition-colors">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Pagination */}
        {totalContacts > PAGE_SIZE && (
          <div className="flex items-center justify-between px-5 py-3 border-t border-slate-100 bg-slate-50/50">
            <span className="text-xs text-slate-500">
              {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, totalContacts)} of {totalContacts}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
                className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
              >← Prev</button>
              <span className="text-xs font-semibold text-slate-600">Page {page + 1} / {Math.ceil(totalContacts / PAGE_SIZE)}</span>
              <button
                onClick={() => setPage((p) => Math.min(Math.ceil(totalContacts / PAGE_SIZE) - 1, p + 1))}
                disabled={(page + 1) * PAGE_SIZE >= totalContacts}
                className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
              >Next →</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
