import React, { useState, useEffect } from 'react'
import { Users2, Download, Save, RefreshCw } from 'lucide-react'
import { api } from '../App'

export default function GroupGrabber() {
  const [devices, setDevices] = useState([])
  const [deviceId, setDeviceId] = useState('')
  const [groups, setGroups] = useState([])
  const [members, setMembers] = useState([])
  const [selectedGroup, setSelectedGroup] = useState(null)
  const [loadingGroups, setLoadingGroups] = useState(false)
  const [loadingMembers, setLoadingMembers] = useState(false)
  const [groupTag, setGroupTag] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api('/api/devices').then((d) => {
      const connected = d.filter((x) => x.currentStatus === 'connected')
      setDevices(connected)
      if (connected.length === 1) setDeviceId(String(connected[0].id))
    }).catch(console.error)
  }, [])

  async function fetchGroups() {
    if (!deviceId) return alert('Please select a device')
    setLoadingGroups(true)
    setGroups([])
    setMembers([])
    setSelectedGroup(null)
    try {
      const data = await api(`/api/devices/${deviceId}/groups`)
      setGroups(data)
    } catch (e) { alert('Error: ' + e.message) }
    finally { setLoadingGroups(false) }
  }

  async function fetchMembers(group) {
    setSelectedGroup(group)
    setLoadingMembers(true)
    setMembers([])
    try {
      const data = await api(`/api/devices/${deviceId}/groups/${encodeURIComponent(group.id)}/members`)
      setMembers(data)
      setGroupTag(group.subject)
    } catch (e) { alert('Error: ' + e.message) }
    finally { setLoadingMembers(false) }
  }

  async function saveAsContacts() {
    if (!members.length) return
    setSaving(true)
    let imported = 0
    for (const m of members) {
      try {
        await api('/api/contacts', {
          method: 'POST',
          body: JSON.stringify({ phone_number: m.phone, name: '', group_tag: groupTag }),
        })
        imported++
      } catch {}
    }
    alert(`Saved ${imported} contacts with group tag "${groupTag}"`)
    setSaving(false)
  }

  function exportCSV() {
    const csv = ['phone_number,group', ...members.map((m) => `${m.phone},${selectedGroup?.subject || ''}`)].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `group-${selectedGroup?.subject || 'members'}.csv`
    a.click()
  }

  return (
    <div className="space-y-5 fade-in">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Group Grabber</h2>
        <p className="text-gray-500 text-sm mt-0.5">Extract member phone numbers from WhatsApp groups</p>
      </div>

      {/* Device select */}
      <div className="card p-5">
        <h3 className="font-semibold text-gray-800 mb-3">Select Device</h3>
        <div className="flex gap-3">
          <select className="input flex-1" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            <option value="">Select connected device…</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.phone_number})</option>)}
          </select>
          <button onClick={fetchGroups} disabled={!deviceId || loadingGroups} className="btn-primary flex items-center gap-2">
            {loadingGroups ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <RefreshCw size={14} />}
            Fetch Groups
          </button>
        </div>
      </div>

      {groups.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Groups list */}
          <div className="card p-5">
            <h3 className="font-semibold text-gray-800 mb-3">Groups ({groups.length})</h3>
            <div className="space-y-1.5 max-h-96 overflow-y-auto">
              {groups.map((g) => (
                <button
                  key={g.id}
                  onClick={() => fetchMembers(g)}
                  className={`w-full text-left p-3 rounded-lg border transition-all ${
                    selectedGroup?.id === g.id
                      ? 'border-[#25D366] bg-green-50'
                      : 'border-gray-100 hover:bg-gray-50'
                  }`}
                >
                  <p className="font-medium text-sm text-gray-800 truncate">{g.subject}</p>
                  <p className="text-xs text-gray-400">{g.participantCount} members</p>
                </button>
              ))}
            </div>
          </div>

          {/* Members */}
          <div className="card p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-gray-800">
                Members {selectedGroup ? `(${members.length})` : ''}
              </h3>
              {members.length > 0 && (
                <div className="flex gap-2">
                  <button onClick={exportCSV} className="btn-secondary flex items-center gap-1.5 text-xs px-3 py-1.5">
                    <Download size={12} />CSV
                  </button>
                  <button onClick={saveAsContacts} disabled={saving} className="btn-primary flex items-center gap-1.5 text-xs px-3 py-1.5">
                    <Save size={12} />{saving ? 'Saving…' : 'Save Contacts'}
                  </button>
                </div>
              )}
            </div>

            {loadingMembers ? (
              <div className="flex items-center justify-center h-32"><div className="animate-spin w-6 h-6 rounded-full border-4 border-[#25D366] border-t-transparent" /></div>
            ) : !selectedGroup ? (
              <div className="flex items-center justify-center h-32 text-gray-400 text-sm">
                <Users2 size={32} className="mr-3 opacity-40" />Select a group to see members
              </div>
            ) : (
              <div>
                <div>
                  <label className="label">Group Tag for Contacts</label>
                  <input className="input mb-3" value={groupTag} onChange={(e) => setGroupTag(e.target.value)} />
                </div>
                <div className="space-y-1 max-h-72 overflow-y-auto">
                  {members.map((m) => (
                    <div key={m.jid} className="flex items-center justify-between py-1.5 px-2 hover:bg-gray-50 rounded">
                      <span className="font-mono text-sm text-gray-700">{m.phone}</span>
                      {m.admin && <span className="badge-blue text-xs">{m.admin}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
