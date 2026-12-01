import React, { useState, useEffect } from 'react'
import { Filter, CheckCircle2, XCircle, Download, Loader2, Smartphone, UserPlus, Check } from 'lucide-react'
import { api } from '../App'

export default function NumberFilter() {
  const [devices, setDevices] = useState([])
  const [deviceId, setDeviceId] = useState('')
  const [input, setInput] = useState('')
  const [results, setResults] = useState(null)
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedCount, setSavedCount] = useState(null)
  const [saveGroup, setSaveGroup] = useState('')

  useEffect(() => {
    api('/api/devices').then((d) => {
      const connected = d.filter((x) => x.currentStatus === 'connected')
      setDevices(connected)
      if (connected.length === 1) setDeviceId(String(connected[0].id))
    }).catch(console.error)
  }, [])

  async function handleCheck() {
    if (!deviceId) return alert('Select a device first')
    const numbers = input.split(/[\n,;]/).map((n) => n.trim().replace(/\D/g, '')).filter((n) => n.length >= 7)
    if (!numbers.length) return alert('Enter at least one phone number')
    setChecking(true)
    setResults(null)
    try {
      setResults(await api('/api/messages/filter', { method: 'POST', body: JSON.stringify({ device_id: deviceId, phone_numbers: numbers }) }))
      setSavedCount(null)
      setSaveGroup('')
    } catch (e) { alert('Error: ' + e.message) }
    finally { setChecking(false) }
  }

  async function saveValidToContacts() {
    if (!results?.valid?.length) return
    setSaving(true)
    try {
      const entries = results.valid.map((phone) => ({ phone, name: '' }))
      const r = await api('/api/contacts/bulk-add', { method: 'POST', body: JSON.stringify({ entries, group_tag: saveGroup || '' }) })
      setSavedCount(r.added)
    } catch (e) { alert('Save failed: ' + e.message) }
    finally { setSaving(false) }
  }

  function downloadList(list, filename) {
    const csv = ['phone_number', ...list].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = filename
    a.click()
  }

  const phoneCount = input.split(/[\n,;]/).map((n) => n.trim()).filter((n) => n.length >= 7).length

  return (
    <div className="space-y-6 fade-in max-w-2xl">
      <div>
        <h1 className="page-title">Number Filter</h1>
        <p className="page-subtitle">Check which phone numbers have WhatsApp</p>
      </div>

      <div className="card p-6 space-y-5">
        <div>
          <label className="label">Device</label>
          {devices.length === 0 ? (
            <div className="alert-warn">
              <Smartphone size={16} className="flex-shrink-0 mt-0.5" />
              No connected devices. Connect a device first.
            </div>
          ) : (
            <select className="input" value={deviceId} onChange={(e) => { setDeviceId(e.target.value); setResults(null); setSavedCount(null) }}>
              <option value="">Select device…</option>
              {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          )}
        </div>
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="label mb-0">Phone Numbers</label>
            {phoneCount > 0 && <span className="badge-blue">{phoneCount} numbers</span>}
          </div>
          <textarea
            className="input resize-none font-mono text-xs"
            rows={10}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={"Enter numbers one per line or comma-separated:\n919876543210\n919876543211\n…"}
          />
        </div>
        <button onClick={handleCheck} disabled={checking || !deviceId || !phoneCount} className="btn-primary w-full py-2.5">
          {checking
            ? <><Loader2 size={15} className="animate-spin" />Checking numbers…</>
            : <><Filter size={15} />Check WhatsApp Numbers</>}
        </button>
      </div>

      {results && (
        <div className="space-y-4 fade-in">
          {/* Summary */}
          <div className="grid grid-cols-3 gap-4">
            <div className="card p-5 text-center ring-1 ring-emerald-100">
              <p className="text-4xl font-extrabold text-emerald-600 tabular-nums">{results.valid.length}</p>
              <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mt-2">On WhatsApp</p>
            </div>
            <div className="card p-5 text-center ring-1 ring-red-100">
              <p className="text-4xl font-extrabold text-red-500 tabular-nums">{results.invalid.length}</p>
              <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mt-2">Not on WA</p>
            </div>
            <div className="card p-5 text-center">
              <p className="text-4xl font-extrabold text-slate-700 tabular-nums">{results.total}</p>
              <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mt-2">Total Checked</p>
            </div>
          </div>

          {/* Save to Contacts */}
          {results.valid.length > 0 && (
            <div className="card p-4 flex flex-col gap-3 border-emerald-100 bg-emerald-50">
              <p className="text-xs font-bold text-emerald-800 uppercase tracking-wider">Save Valid Numbers to Contacts</p>
              <div className="flex gap-2">
                <input
                  className="input flex-1 py-1.5 text-sm"
                  placeholder="Group tag (optional)"
                  value={saveGroup}
                  onChange={(e) => setSaveGroup(e.target.value)}
                />
                <button onClick={saveValidToContacts} disabled={saving || savedCount !== null} className="btn-primary whitespace-nowrap">
                  {saving
                    ? <><Loader2 size={13} className="animate-spin" />Saving…</>
                    : savedCount !== null
                      ? <><Check size={13} />{savedCount} saved!</>
                      : <><UserPlus size={13} />Save {results.valid.length} to Contacts</>}
                </button>
              </div>
            </div>
          )}

          {/* Export */}
          <div className="flex gap-3">
            <button onClick={() => downloadList(results.valid, 'valid-whatsapp.csv')} disabled={!results.valid.length}
              className="btn-primary flex-1">
              <Download size={14} />Export Valid ({results.valid.length})
            </button>
            <button onClick={() => downloadList(results.invalid, 'invalid-numbers.csv')} disabled={!results.invalid.length}
              className="btn-secondary flex-1">
              <Download size={14} />Export Invalid ({results.invalid.length})
            </button>
          </div>

          {/* Results */}
          <div className="card overflow-hidden">
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-50">
              {results.valid.map((p) => (
                <div key={p} className="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50 transition-colors">
                  <CheckCircle2 size={15} className="text-emerald-500 flex-shrink-0" />
                  <span className="font-mono text-sm text-slate-700 flex-1">{p}</span>
                  <span className="badge-green">WhatsApp</span>
                </div>
              ))}
              {results.invalid.map((p) => (
                <div key={p} className="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50 transition-colors">
                  <XCircle size={15} className="text-red-400 flex-shrink-0" />
                  <span className="font-mono text-sm text-slate-400 flex-1">{p}</span>
                  <span className="badge-red">Not on WA</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
