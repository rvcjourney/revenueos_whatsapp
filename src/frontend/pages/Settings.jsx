import React, { useState, useEffect } from 'react'
import { Settings2, Save, Database, Check, Shield, Clock, Lock, Eye, EyeOff,
  LogOut, KeyRound, Users, Plus, Trash2, UserCheck, UserX, Edit3, X } from 'lucide-react'
import { api, API_URL, authHeaders } from '../App'

// ─── User Management (admin only) ────────────────────────────────────────────
function UserManagement() {
  const [users, setUsers]       = useState([])
  const [loading, setLoading]   = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editUser, setEditUser] = useState(null)
  const [form, setForm]         = useState({ name: '', email: '', password: '', role: 'staff' })
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState('')

  async function load() {
    try { setUsers(await api('/api/users')) } catch {}
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  function openAdd() {
    setEditUser(null)
    setForm({ name: '', email: '', password: '', role: 'staff' })
    setError('')
    setShowForm(true)
  }

  function openEdit(u) {
    setEditUser(u)
    setForm({ name: u.name, email: u.email, password: '', role: u.role })
    setError('')
    setShowForm(true)
  }

  async function handleSave(e) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      if (editUser) {
        const body = { name: form.name, email: form.email, role: form.role }
        if (form.password) body.password = form.password
        await api(`/api/users/${editUser.id}`, { method: 'PUT', body: JSON.stringify(body) })
      } else {
        await api('/api/users', { method: 'POST', body: JSON.stringify(form) })
      }
      setShowForm(false)
      load()
    } catch (e) { setError(e.message) }
    finally { setSaving(false) }
  }

  async function toggleActive(u) {
    if (u.is_active && !confirm(`Deactivate "${u.name}"? They will no longer be able to log in.`)) return
    try {
      await api(`/api/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ is_active: u.is_active ? 0 : 1 }) })
      load()
    } catch (e) { alert(e.message) }
  }

  async function handleDelete(u) {
    if (!confirm(`Delete user "${u.name}"? This cannot be undone.`)) return
    try { await api(`/api/users/${u.id}`, { method: 'DELETE' }); load() }
    catch (e) { alert(e.message) }
  }

  if (loading) return <div className="flex justify-center py-6"><div className="spinner" /></div>

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-slate-500">{users.filter((u) => u.is_active).length} / 10 active users</p>
        </div>
        {users.filter((u) => u.is_active).length < 10 && (
          <button onClick={openAdd} className="btn-primary text-sm">
            <Plus size={14} />Add User
          </button>
        )}
      </div>

      {/* Add / Edit form */}
      {showForm && (
        <div className="border border-[#25D366]/30 bg-emerald-50/30 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between mb-1">
            <p className="text-sm font-bold text-slate-700">{editUser ? 'Edit User' : 'Add New User'}</p>
            <button onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-600">
              <X size={15} />
            </button>
          </div>
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Full Name</label>
                <input className="input" placeholder="John Doe" value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
              </div>
              <div>
                <label className="label">Email</label>
                <input type="email" className="input" placeholder="john@company.com" value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} required />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">{editUser ? 'New Password (leave blank to keep)' : 'Password'}</label>
                <input type="password" className="input" placeholder="Min. 4 characters" value={form.password}
                  onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                  required={!editUser} minLength={4} />
              </div>
              <div>
                <label className="label">Role</label>
                <select className="input" value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>
                  <option value="staff">Staff</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>
            {error && <p className="text-sm text-red-500">{error}</p>}
            <div className="flex gap-2">
              <button type="submit" disabled={saving} className="btn-primary">
                {saving ? <><span className="spinner-sm" />Saving…</> : <><Check size={14} />{editUser ? 'Update' : 'Create User'}</>}
              </button>
              <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button>
            </div>
          </form>
        </div>
      )}

      {/* User list */}
      <div className="space-y-2">
        {users.map((u) => (
          <div key={u.id} className={`flex items-center gap-3 p-3 rounded-xl border ${u.is_active ? 'bg-white border-slate-100' : 'bg-slate-50 border-slate-100 opacity-60'}`}>
            <div className="w-9 h-9 bg-slate-100 rounded-xl flex items-center justify-center flex-shrink-0">
              <span className="text-sm font-bold text-slate-600">{u.name.charAt(0).toUpperCase()}</span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold text-slate-800 truncate">{u.name}</p>
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full flex-shrink-0 ${
                  u.role === 'admin' ? 'bg-purple-100 text-purple-700' : 'bg-slate-200 text-slate-600'
                }`}>{u.role}</span>
                {!u.is_active && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-red-100 text-red-600 flex-shrink-0">Inactive · needs approval</span>}
              </div>
              <p className="text-xs text-slate-400 truncate">{u.email}</p>
            </div>
            <div className="flex items-center gap-1 flex-shrink-0">
              <button onClick={() => openEdit(u)} className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors" title="Edit">
                <Edit3 size={13} />
              </button>
              <button onClick={() => toggleActive(u)} className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors" title={u.is_active ? 'Deactivate' : 'Approve / activate'}>
                {u.is_active ? <UserX size={13} /> : <UserCheck size={13} />}
              </button>
              <button onClick={() => handleDelete(u)} className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 transition-colors" title="Delete">
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

const SENDING_KEYS = [
  'default_delay_min', 'default_delay_max', 'break_every', 'break_min_minutes', 'break_max_minutes', 'daily_limit',
  'send_hours_enabled', 'send_hours_start', 'send_hours_end', 'auto_retry', 'reply_typing',
]

const PRESETS = [
  { name: 'New number',  hint: 'First month', values: { default_delay_min: '20', default_delay_max: '60', break_every: '15', break_min_minutes: '5', break_max_minutes: '15', daily_limit: '20' } },
  { name: 'Growing',     hint: '1–3 months old', values: { default_delay_min: '8',  default_delay_max: '25', break_every: '25', break_min_minutes: '3', break_max_minutes: '8',  daily_limit: '50' } },
  { name: 'Established', hint: 'Older, people reply', values: { default_delay_min: '8', default_delay_max: '20', break_every: '30', break_min_minutes: '3', break_max_minutes: '8', daily_limit: '150' } },
]

// Average messages per hour including breaks
function messagesPerHour(s) {
  const mid = (a, b) => (Number(a) + Number(b)) / 2
  const every = Number(s.break_every)
  const seconds = mid(s.default_delay_min, s.default_delay_max) + (every > 0 ? (mid(s.break_min_minutes, s.break_max_minutes) * 60) / every : 0)
  return seconds > 0 ? Math.round(3600 / seconds) : 0
}

// ─── Main Settings page ───────────────────────────────────────────────────────
// Read-only: the connection is set up on the server (.env)
function SupabaseStatus() {
  const [s, setS] = useState(null)
  useEffect(() => {
    const load = () => api('/api/sync/status').then(setS).catch(() => {})
    load()
    const t = setInterval(load, 10000)
    return () => clearInterval(t)
  }, [])
  if (!s?.enabled) return null
  const [tone, text] =
    !s.connected ? ['text-red-500', 'Not connected. Changes are kept here and copied when it is back.']
    : !s.project ? ['text-amber-600', 'Connected, but this account is not linked to a project, so nothing is copied.']
    : s.failing ? ['text-red-500', `Copying to ${s.project} failed and will be retried. See the server log.`]
    : s.pending ? ['text-amber-600', `Copying to ${s.project}: ${s.pending} waiting`]
    : ['text-emerald-600', `Connected to ${s.project}. Everything is copied.`]
  return (
    <div className="card p-6 space-y-2">
      <h3 className="section-title"><Database size={16} className="text-slate-400" />Supabase</h3>
      <p className={`text-sm font-medium ${tone}`}>{text}</p>
      {s.lastSyncAt && <p className="text-xs text-slate-400">Last checked {new Date(s.lastSyncAt).toLocaleTimeString()}</p>}
    </div>
  )
}

export default function Settings({ onLogout, onAppNameChange, currentUser }) {
  const [settings, setSettings] = useState({
    app_name: 'WAMarketer Pro',
    default_delay_min: '8',
    default_delay_max: '25',
    break_every: '25',
    break_min_minutes: '3',
    break_max_minutes: '8',
    daily_limit: '50',
    send_hours_enabled: '0',
    send_hours_start: '09:00',
    send_hours_end: '20:00',
    reply_typing: '1',
    auto_retry: '1',
    notifications_enabled: '1',
    default_device_id: '',
  })
  const [devices, setDevices]   = useState([])
  const [loading, setLoading]   = useState(true)
  const [saving, setSaving]     = useState(false)
  const [saved, setSaved]       = useState(false)

  // Change own password
  const [pwForm, setPwForm]     = useState({ current: '', next: '', confirm: '' })
  const [showPw, setShowPw]     = useState(false)
  const [pwSaving, setPwSaving] = useState(false)
  const [pwMsg, setPwMsg]       = useState(null)

  useEffect(() => {
    Promise.all([api('/api/settings'), api('/api/devices')])
      .then(([s, d]) => { setSettings((prev) => ({ ...prev, ...s })); setDevices(d) })
      .catch(console.error)
      .finally(() => setLoading(false))
  }, [])

  const set = (k, v) => setSettings((s) => ({ ...s, [k]: v }))

  async function handleSave(e) {
    e.preventDefault()
    setSaving(true)
    try {
      const { app_name, notifications_enabled, default_device_id } = settings
      await api('/api/settings', { method: 'PUT', body: JSON.stringify({
        app_name, notifications_enabled, default_device_id,
        ...Object.fromEntries(SENDING_KEYS.map((k) => [k, settings[k]])),
        // Sending hours are in the user's own timezone
        send_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }) })
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
      if (onAppNameChange && app_name) onAppNameChange(app_name)
    } catch (e) { alert('Save failed: ' + e.message) }
    finally { setSaving(false) }
  }

  async function handleChangePassword(e) {
    e.preventDefault()
    if (pwForm.next !== pwForm.confirm) { setPwMsg({ ok: false, text: 'Passwords do not match' }); return }
    setPwSaving(true)
    setPwMsg(null)
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: pwForm.current, new_password: pwForm.next }),
      })
      setPwForm({ current: '', next: '', confirm: '' })
      setPwMsg({ ok: true, text: 'Password updated successfully' })
    } catch (e) { setPwMsg({ ok: false, text: e.message }) }
    finally { setPwSaving(false) }
  }

  if (loading) return <div className="flex items-center justify-center h-48"><div className="spinner" /></div>

  return (
    <div className="space-y-6 fade-in max-w-2xl">
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="page-subtitle">Configure your WAMarketer Pro preferences</p>
      </div>

      <form onSubmit={handleSave} className="space-y-5">
        {/* App Settings */}
        <div className="card p-6 space-y-5">
          <h3 className="section-title"><Settings2 size={16} className="text-[#25D366]" />App Settings</h3>
          <div>
            <label className="label">Application Name</label>
            <input className="input" value={settings.app_name} onChange={(e) => set('app_name', e.target.value)} />
          </div>
          <div>
            <label className="label">Default Device</label>
            <select className="input" value={settings.default_device_id} onChange={(e) => set('default_device_id', e.target.value)}>
              <option value="">None (select manually)</option>
              {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
        </div>

        {/* Sending Settings */}
        <div className="card p-6 space-y-5">
          <h3 className="section-title"><Clock size={16} className="text-slate-400" />Sending Settings</h3>
          <div className="grid grid-cols-3 gap-3">
            {PRESETS.map((p) => {
              const active = Object.entries(p.values).every(([k, v]) => String(settings[k]) === v)
              return (
                <button
                  key={p.name} type="button"
                  onClick={() => setSettings((s) => ({ ...s, ...p.values }))}
                  className={`p-3 rounded-xl border text-left transition-all ${active
                    ? 'border-[#25D366] bg-[#25D366]/5 ring-2 ring-[#25D366]/20'
                    : 'border-slate-200 hover:border-slate-300 bg-white'}`}
                >
                  <p className="text-sm font-bold text-slate-700">{p.name}</p>
                  <p className="text-xs text-slate-400">{p.hint}</p>
                </button>
              )
            })}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Min delay (seconds)</label>
              <input type="number" className="input" min={1} max={600} required value={settings.default_delay_min}
                onChange={(e) => set('default_delay_min', e.target.value)} />
            </div>
            <div>
              <label className="label">Max delay (seconds)</label>
              <input type="number" className="input" min={1} max={600} required value={settings.default_delay_max}
                onChange={(e) => set('default_delay_max', e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="label">Break every (messages)</label>
              <input type="number" className="input" min={0} max={1000} required value={settings.break_every}
                onChange={(e) => set('break_every', e.target.value)} />
            </div>
            <div>
              <label className="label">Shortest break (min)</label>
              <input type="number" className="input" min={1} max={240} required value={settings.break_min_minutes}
                onChange={(e) => set('break_min_minutes', e.target.value)} />
            </div>
            <div>
              <label className="label">Longest break (min)</label>
              <input type="number" className="input" min={1} max={240} required value={settings.break_max_minutes}
                onChange={(e) => set('break_max_minutes', e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Daily limit per phone (0 = none, not advised)</label>
              <input type="number" className="input" min={0} max={100000} required value={settings.daily_limit}
                onChange={(e) => set('daily_limit', e.target.value)} />
            </div>
          </div>

          <div className="space-y-3">
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative">
                <input type="checkbox" className="sr-only peer" checked={settings.send_hours_enabled === '1'}
                  onChange={(e) => set('send_hours_enabled', e.target.checked ? '1' : '0')} />
                <div className="w-10 h-5 bg-slate-200 rounded-full peer-checked:bg-[#25D366] transition-colors" />
                <div className="absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-all peer-checked:translate-x-5" />
              </div>
              <span className="text-sm text-slate-700 font-medium">Only send during these hours</span>
            </label>
            {settings.send_hours_enabled === '1' && (
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="label">From</label>
                  <input type="time" className="input" required value={settings.send_hours_start} onChange={(e) => set('send_hours_start', e.target.value)} />
                </div>
                <div>
                  <label className="label">Until</label>
                  <input type="time" className="input" required value={settings.send_hours_end} onChange={(e) => set('send_hours_end', e.target.value)} />
                </div>
              </div>
            )}
          </div>

          <div className="alert-warn">
            <Shield size={16} className="flex-shrink-0 mt-0.5" />
            <span>
              About {messagesPerHour(settings)} messages an hour. Slower sending lowers ban risk but can't remove it:
              message only people who agreed to hear from you. These limits are cautious estimates; WhatsApp publishes none. Replies of STOP are skipped automatically.
            </span>
          </div>
          <div className="space-y-3">
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative">
                <input type="checkbox" className="sr-only peer" checked={settings.auto_retry === '1'}
                  onChange={(e) => set('auto_retry', e.target.checked ? '1' : '0')} />
                <div className="w-10 h-5 bg-slate-200 rounded-full peer-checked:bg-[#25D366] transition-colors" />
                <div className="absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-all peer-checked:translate-x-5" />
              </div>
              <span className="text-sm text-slate-700 font-medium">Auto-retry failed messages once</span>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative">
                <input type="checkbox" className="sr-only peer" checked={settings.reply_typing === '1'}
                  onChange={(e) => set('reply_typing', e.target.checked ? '1' : '0')} />
                <div className="w-10 h-5 bg-slate-200 rounded-full peer-checked:bg-[#25D366] transition-colors" />
                <div className="absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-all peer-checked:translate-x-5" />
              </div>
              <span className="text-sm text-slate-700 font-medium">Show “typing…” before auto replies and welcome messages</span>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative">
                <input type="checkbox" className="sr-only peer" checked={settings.notifications_enabled === '1'}
                  onChange={(e) => set('notifications_enabled', e.target.checked ? '1' : '0')} />
                <div className="w-10 h-5 bg-slate-200 rounded-full peer-checked:bg-[#25D366] transition-colors" />
                <div className="absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-all peer-checked:translate-x-5" />
              </div>
              <span className="text-sm text-slate-700 font-medium">Show notifications for campaigns</span>
            </label>
          </div>
        </div>

        {/* Database */}
        <div className="card p-6 space-y-4">
          <h3 className="section-title"><Database size={16} className="text-slate-400" />Database</h3>
          <button
            className="btn-secondary w-fit"
            onClick={async () => {
              const res = await fetch(`${API_URL}/api/backup`, { headers: authHeaders() })
              const blob = await res.blob()
              const url = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = url
              a.download = `wamarketer-backup-${new Date().toISOString().split('T')[0]}.db`
              a.click()
              URL.revokeObjectURL(url)
            }}
          >
            <Database size={14} />Download Backup
          </button>
          <p className="text-xs text-slate-400">
            Your data is stored in <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded-lg">database.db</code>. Download a backup regularly.
          </p>
        </div>

        <SupabaseStatus />

        <button type="submit" disabled={saving} className="btn-primary w-full py-3 text-base">
          {saved ? <><Check size={16} />Settings Saved!</>
            : saving ? <><span className="spinner-sm" />Saving…</>
            : <><Save size={16} />Save Settings</>}
        </button>
      </form>

      {/* User Management — admin only */}
      {currentUser?.role === 'admin' && (
        <div className="card p-6 space-y-4">
          <h3 className="section-title"><Users size={16} className="text-[#25D366]" />Team Members</h3>
          <UserManagement />
        </div>
      )}

      {/* Change Password */}
      <div className="card p-6 space-y-4">
        <h3 className="section-title"><Lock size={16} className="text-[#25D366]" />Change My Password</h3>
        <form onSubmit={handleChangePassword} className="space-y-3">
          <div>
            <label className="label">Current Password</label>
            <input type={showPw ? 'text' : 'password'} className="input" placeholder="Enter current password"
              value={pwForm.current} onChange={(e) => setPwForm((f) => ({ ...f, current: e.target.value }))} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">New Password</label>
              <div className="relative">
                <input type={showPw ? 'text' : 'password'} className="input pr-9" placeholder="Min. 4 characters"
                  value={pwForm.next} onChange={(e) => setPwForm((f) => ({ ...f, next: e.target.value }))} required />
                <button type="button" onClick={() => setShowPw((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600" tabIndex={-1}>
                  {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
            <div>
              <label className="label">Confirm Password</label>
              <input type={showPw ? 'text' : 'password'} className="input" placeholder="Repeat password"
                value={pwForm.confirm} onChange={(e) => setPwForm((f) => ({ ...f, confirm: e.target.value }))} required />
            </div>
          </div>
          {pwForm.next && pwForm.confirm && pwForm.next !== pwForm.confirm && (
            <p className="text-xs text-red-500">Passwords do not match.</p>
          )}
          {pwMsg && <p className={`text-sm font-medium ${pwMsg.ok ? 'text-emerald-600' : 'text-red-500'}`}>{pwMsg.text}</p>}
          <button type="submit" disabled={pwSaving || !pwForm.next || pwForm.next.length < 4 || pwForm.next !== pwForm.confirm} className="btn-primary">
            {pwSaving ? <><span className="spinner-sm" />Saving…</> : <><KeyRound size={14} />Update Password</>}
          </button>
        </form>
      </div>

      {/* Sign out */}
      {onLogout && (
        <div className="card p-4">
          <button onClick={() => { if (confirm('Sign out and return to login?')) onLogout() }}
            className="flex items-center gap-2 text-sm font-semibold text-red-500 hover:text-red-700 transition-colors">
            <LogOut size={15} />Sign Out
          </button>
        </div>
      )}

      {/* About */}
      <div className="card p-6">
        <h3 className="section-title mb-4">About</h3>
        <div className="space-y-2 text-sm text-slate-600">
          <div className="flex justify-between py-1.5 border-b border-slate-50">
            <span className="text-slate-400">Version</span><span className="font-semibold text-slate-700">1.0.0</span>
          </div>
          <div className="flex justify-between py-1.5 border-b border-slate-50">
            <span className="text-slate-400">Stack</span><span className="font-semibold text-slate-700">React + Node.js + SQLite</span>
          </div>
          <div className="flex justify-between py-1.5">
            <span className="text-slate-400">WhatsApp</span><span className="font-semibold text-slate-700">QR code (linked device)</span>
          </div>
        </div>
      </div>
    </div>
  )
}
