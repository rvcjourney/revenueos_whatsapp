import React, { useState, useEffect, useCallback } from 'react'
import { Smartphone, Plus, Trash2, RefreshCw, Wifi, WifiOff, QrCode, CheckCircle, AlertTriangle, X, Shield, Send } from 'lucide-react'
import { api, API_URL, useSSE } from '../App'

function QrCountdown({ qrReceivedAt }) {
  const QR_TTL = 60
  const [remaining, setRemaining] = useState(QR_TTL)

  useEffect(() => {
    const start = qrReceivedAt || Date.now()
    const tick = () => {
      const elapsed = Math.floor((Date.now() - start) / 1000)
      setRemaining(Math.max(0, QR_TTL - elapsed))
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [qrReceivedAt])

  const pct = (remaining / QR_TTL) * 100
  const color = remaining > 20 ? 'bg-emerald-500' : remaining > 10 ? 'bg-amber-500' : 'bg-red-500'

  return (
    <div className="w-full space-y-1">
      <div className="flex justify-between text-xs">
        <span className={remaining === 0 ? 'text-red-500 font-bold' : 'text-slate-500'}>
          {remaining === 0 ? 'QR expired — reconnect' : `Expires in ${remaining}s`}
        </span>
      </div>
      <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
        <div className={`h-1.5 rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function DailyLimitInput({ device, onLimitSaved }) {
  const [limit, setLimit] = useState(String(device.daily_limit || ''))
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      await api(`/api/devices/${device.id}/limit`, {
        method: 'PATCH',
        body: JSON.stringify({ daily_limit: parseInt(limit) || 0 }),
      })
      onLimitSaved(device.id, parseInt(limit) || 0)
    } catch (e) { alert('Error: ' + e.message) }
    finally { setSaving(false) }
  }

  const sent    = device.sent_last_25h || 0
  const lim     = device.daily_limit   || 0
  const pct     = lim > 0 ? Math.min(100, Math.round((sent / lim) * 100)) : 0
  const barColor = pct >= 100 ? 'bg-red-500' : pct >= 75 ? 'bg-amber-500' : 'bg-emerald-500'

  return (
    <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
      <div className="flex items-center gap-2">
        <Shield size={13} className="text-slate-400" />
        <span className="text-xs font-semibold text-slate-600">Daily Send Limit</span>
      </div>

      {lim > 0 && (
        <div className="space-y-1">
          <div className="flex justify-between text-xs">
            <span className="text-slate-500 flex items-center gap-1"><Send size={10} />{sent} sent in last 25h</span>
            <span className={`font-bold ${pct >= 100 ? 'text-red-500' : 'text-slate-500'}`}>{sent} / {lim}</span>
          </div>
          <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
            <div className={`h-1.5 rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
          </div>
          {pct >= 100 && <p className="text-[10px] text-red-500 font-semibold">Limit reached — campaign auto-paused until 25h window resets</p>}
        </div>
      )}

      <div className="flex gap-2 items-center">
        <input
          type="number"
          min="0"
          max="10000"
          className="input text-xs py-1.5 w-24"
          placeholder="0 = no limit"
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
        />
        <button onClick={save} disabled={saving} className="btn-primary text-xs py-1.5 px-3">
          {saving ? 'Saving…' : 'Set Limit'}
        </button>
        {lim > 0 && (
          <button onClick={() => { setLimit('0'); }} className="text-xs text-slate-400 hover:text-red-400">
            Clear
          </button>
        )}
      </div>
      <p className="text-[10px] text-slate-400">0 = unlimited. Campaigns auto-pause when limit hit, resume after 25 hours.</p>
    </div>
  )
}

function DeviceCard({ device, onDelete, onReconnect, onLimitSaved }) {
  const isConnected = device.currentStatus === 'connected'
  const isConnecting = device.currentStatus === 'connecting'

  return (
    <div className={`card p-5 flex flex-col gap-4 transition-all ${isConnected ? 'ring-1 ring-emerald-100' : ''}`}>
      {/* Header */}
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
            isConnected ? 'bg-emerald-50' : isConnecting ? 'bg-amber-50' : 'bg-slate-100'
          }`}>
            <Smartphone size={22} className={isConnected ? 'text-[#25D366]' : isConnecting ? 'text-amber-500' : 'text-slate-400'} />
          </div>
          <div>
            <p className="font-bold text-slate-800">{device.name}</p>
            <p className="text-xs text-slate-400 mt-0.5">{device.phone_number || 'Not connected'}</p>
          </div>
        </div>
        <div>
          {isConnected
            ? <span className="badge-green"><span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse" />Online</span>
            : isConnecting
            ? <span className="badge-amber">Connecting…</span>
            : <span className="badge-red"><span className="w-1.5 h-1.5 bg-red-500 rounded-full" />Offline</span>}
        </div>
      </div>

      {/* QR Code */}
      {device.qr && !isConnected && (
        <div className="flex flex-col items-center gap-3 p-4 bg-slate-50 rounded-2xl">
          <p className="text-xs text-slate-500 font-semibold">Scan with WhatsApp to connect</p>
          <img src={device.qr} alt="QR Code" className="w-44 h-44 rounded-xl shadow-sm" />
          <QrCountdown qrReceivedAt={device.qrReceivedAt} />
          <p className="text-xs text-slate-400 text-center">Open WhatsApp → Linked Devices → Link a Device</p>
        </div>
      )}

      {!device.qr && !isConnected && (
        <div className="flex items-center justify-center gap-2 p-4 bg-slate-50 rounded-2xl">
          <QrCode size={16} className="text-slate-400" />
          <p className="text-sm text-slate-500">
            {isConnecting
              ? <span className="flex items-center gap-2">Generating QR code… <span className="w-4 h-4 rounded-full border-2 border-amber-400 border-t-transparent animate-spin" /></span>
              : 'Device disconnected'}
          </p>
        </div>
      )}

      {isConnected && (
        <div className="flex items-center gap-2.5 p-3 bg-emerald-50 rounded-2xl border border-emerald-100">
          <CheckCircle size={16} className="text-emerald-600 flex-shrink-0" />
          <p className="text-sm text-emerald-700 font-medium">Connected — ready to send</p>
        </div>
      )}

      {/* Daily limit */}
      <DailyLimitInput device={device} onLimitSaved={onLimitSaved} />

      {/* Actions */}
      <div className="flex gap-2 mt-auto">
        {!isConnected && (
          <button onClick={() => onReconnect(device.id)} className="btn-primary flex-1">
            <RefreshCw size={14} />Reconnect
          </button>
        )}
        <button onClick={() => onDelete(device.id, device.name)} className="btn-secondary px-3">
          <Trash2 size={14} className="text-red-400" />
        </button>
      </div>
    </div>
  )
}

function DeleteConfirmModal({ device, onConfirm, onCancel }) {
  if (!device) return null
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal-box p-6 max-w-sm" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-4 mb-5">
          <div className="w-10 h-10 rounded-2xl bg-red-50 flex items-center justify-center flex-shrink-0">
            <AlertTriangle size={20} className="text-red-500" />
          </div>
          <div className="flex-1">
            <h3 className="font-bold text-slate-900 text-base">Delete Device</h3>
            <p className="text-sm text-slate-500 mt-1">
              Are you sure you want to delete <span className="font-semibold text-slate-700">"{device.name}"</span>?
              This will disconnect it from WhatsApp.
            </p>
          </div>
          <button onClick={onCancel} className="p-1 text-slate-400 hover:text-slate-600 transition-colors">
            <X size={16} />
          </button>
        </div>
        <div className="flex gap-2">
          <button
            onClick={onConfirm}
            className="flex-1 btn-danger justify-center"
          >
            <Trash2 size={14} />Delete Device
          </button>
          <button onClick={onCancel} className="flex-1 btn-secondary justify-center">Cancel</button>
        </div>
      </div>
    </div>
  )
}

export default function Devices() {
  const [devices, setDevices] = useState([])
  const [loading, setLoading] = useState(true)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null) // { id, name }
  const { subscribe } = useSSE()

  const load = useCallback(async () => {
    try {
      setDevices(await api('/api/devices'))
    } catch (e) { console.error(e) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => {
    load()
    const unsub1 = subscribe('device_status', (ev) => {
      setDevices((prev) => prev.map((d) =>
        d.id === ev.deviceId ? { ...d, currentStatus: ev.status, phone_number: ev.phone || d.phone_number } : d
      ))
    })
    const unsub2 = subscribe('qr', (ev) => {
      setDevices((prev) => prev.map((d) =>
        d.id === ev.deviceId ? { ...d, qr: ev.qr, qrReceivedAt: Date.now(), currentStatus: 'connecting' } : d
      ))
    })
    return () => { unsub1(); unsub2() }
  }, [load, subscribe])

  // Poll every 3s while any device is connecting — catches QR codes missed by SSE
  useEffect(() => {
    const hasConnecting = devices.some((d) => d.currentStatus === 'connecting' || (!d.qr && d.currentStatus !== 'connected'))
    if (!hasConnecting) return
    const timer = setInterval(async () => {
      try {
        const fresh = await api('/api/devices')
        setDevices((prev) => fresh.map((f) => {
          const existing = prev.find((p) => p.id === f.id)
          // Keep qrReceivedAt from state if QR hasn't changed
          return existing?.qr === f.qr ? { ...f, qrReceivedAt: existing.qrReceivedAt } : { ...f, qrReceivedAt: f.qr ? Date.now() : undefined }
        }))
      } catch {}
    }, 3000)
    return () => clearInterval(timer)
  }, [devices])

  async function handleAdd() {
    if (!newName.trim()) return
    setAdding(true)
    try {
      const device = await api('/api/devices', { method: 'POST', body: JSON.stringify({ name: newName.trim() }) })
      setDevices((prev) => [device, ...prev])
      setNewName('')
      setShowForm(false)
    } catch (e) { alert('Error: ' + e.message) }
    finally { setAdding(false) }
  }

  function handleDelete(id, name) {
    setDeleteTarget({ id, name })
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    const { id } = deleteTarget
    setDeleteTarget(null)
    try {
      await api(`/api/devices/${id}`, { method: 'DELETE' })
      setDevices((prev) => prev.filter((d) => d.id !== id))
    } catch (e) { alert('Error: ' + e.message) }
  }

  async function handleReconnect(id) {
    try {
      await api(`/api/devices/${id}/reconnect`, { method: 'POST' })
      setDevices((prev) => prev.map((d) => d.id === id ? { ...d, currentStatus: 'connecting', qr: null } : d))
    } catch (e) { alert('Error: ' + e.message) }
  }

  function handleLimitSaved(id, daily_limit) {
    setDevices((prev) => prev.map((d) => d.id === id ? { ...d, daily_limit } : d))
  }

  return (
    <div className="space-y-6 fade-in">
      <DeleteConfirmModal
        device={deleteTarget}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <div className="page-header">
        <div>
          <h1 className="page-title">Devices</h1>
          <p className="page-subtitle">Manage your WhatsApp device connections</p>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="btn-secondary"><RefreshCw size={14} />Refresh</button>
          <button onClick={() => setShowForm(true)} className="btn-primary"><Plus size={14} />Add Device</button>
        </div>
      </div>

      {showForm && (
        <div className="card p-6 fade-in">
          <h3 className="font-bold text-slate-800 mb-5">Add New Device</h3>
          <div className="flex gap-3 items-end">
            <div className="flex-1">
              <label className="label">Device Name</label>
              <input
                className="input"
                placeholder="e.g. Marketing Phone 1"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
                autoFocus
              />
            </div>
            <button onClick={handleAdd} disabled={adding} className="btn-primary">
              {adding ? <><span className="spinner-sm" />Adding…</> : 'Add & Connect'}
            </button>
            <button onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button>
          </div>
          <p className="text-xs text-slate-400 mt-3">After adding, a QR code will appear. Scan it with WhatsApp on your phone.</p>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-48"><div className="spinner" /></div>
      ) : devices.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mb-4">
              <Smartphone size={28} className="text-slate-300" />
            </div>
            <p className="text-slate-600 font-semibold mb-1">No devices yet</p>
            <p className="text-slate-400 text-sm mb-5">Add a device to start sending WhatsApp messages</p>
            <button onClick={() => setShowForm(true)} className="btn-primary">Add Your First Device</button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {devices.map((device) => (
            <DeviceCard key={device.id} device={device} onDelete={handleDelete} onReconnect={handleReconnect} onLimitSaved={handleLimitSaved} />
          ))}
        </div>
      )}
    </div>
  )
}
