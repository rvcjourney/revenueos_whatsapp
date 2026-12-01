import React, { useState, useEffect } from 'react'
import { UserX, RotateCcw, Search } from 'lucide-react'
import { api } from '../App'

export default function Unsubscribers() {
  const [contacts, setContacts] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [resubscribing, setResubscribing] = useState(null) // id of contact being resubscribed

  const load = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ subscribed: '0' })
      if (search) params.set('search', search)
      const r = await api(`/api/contacts?${params}`)
      setContacts(r.contacts || r)
    } finally { setLoading(false) }
  }

  useEffect(() => { load() }, [search])

  async function handleResubscribe(id) {
    setResubscribing(id)
    try {
      await api(`/api/contacts/${id}/resubscribe`, { method: 'POST' })
      setContacts((p) => p.filter((c) => c.id !== id))
    } catch (e) { alert('Error: ' + e.message) }
    finally { setResubscribing(null) }
  }

  return (
    <div className="space-y-6 fade-in">
      <div>
        <h1 className="page-title">Unsubscribers</h1>
        <p className="page-subtitle">Contacts who opted out — automatically skipped in campaigns</p>
      </div>

      <div className="alert-warn">
        <UserX size={16} className="flex-shrink-0 mt-0.5" />
        <p>These contacts will <strong>never receive campaign messages</strong>. They unsubscribed by replying <code className="font-mono bg-amber-100 px-1.5 py-0.5 rounded-lg text-xs">STOP</code> or were manually unsubscribed.</p>
      </div>

      <div className="relative">
        <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input className="input pl-9" placeholder="Search unsubscribers…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-40"><div className="spinner" /></div>
      ) : contacts.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mb-4">
              <UserX size={28} className="text-slate-300" />
            </div>
            <p className="text-slate-600 font-semibold mb-1">No unsubscribers {search ? 'found' : 'yet'}</p>
            <p className="text-slate-400 text-sm">{search ? 'Try a different search term' : 'Great! All your contacts are subscribed.'}</p>
          </div>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/50">
                  <th className="table-header text-left">Name</th>
                  <th className="table-header text-left">Phone</th>
                  <th className="table-header text-left">Group</th>
                  <th className="table-header text-left">Added</th>
                  <th className="table-header text-left">Action</th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((c) => (
                  <tr key={c.id} className="table-row">
                    <td className="table-cell font-medium text-slate-800">{c.name || <span className="text-slate-300">—</span>}</td>
                    <td className="table-cell font-mono text-slate-600 text-xs">{c.phone_number}</td>
                    <td className="table-cell">
                      {c.group_tag ? <span className="badge-blue">{c.group_tag}</span> : <span className="text-slate-300">—</span>}
                    </td>
                    <td className="table-cell text-slate-400 text-xs">{new Date(c.created_at).toLocaleDateString()}</td>
                    <td className="table-cell">
                      <button
                        onClick={() => handleResubscribe(c.id)}
                        disabled={resubscribing === c.id}
                        className="flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800 font-semibold transition-colors disabled:opacity-50 disabled:cursor-wait"
                      >
                        <RotateCcw size={12} className={resubscribing === c.id ? 'animate-spin' : ''} />
                        {resubscribing === c.id ? 'Saving…' : 'Re-subscribe'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 border-t border-slate-50 text-xs text-slate-400 font-medium">{contacts.length} unsubscribers</div>
        </div>
      )}
    </div>
  )
}
