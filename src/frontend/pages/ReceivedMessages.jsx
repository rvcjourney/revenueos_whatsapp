import React, { useState, useEffect, useCallback } from 'react'
import { Inbox, Send, Search, RefreshCw, Trash2, Building2, Megaphone, X, MessageCircle, ChevronDown, ChevronUp } from 'lucide-react'
import { api, useSSE } from '../App'

function relativeTime(ts) {
  const diff = Date.now() - new Date(ts).getTime()
  if (diff < 60000) return 'Just now'
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`
  return new Date(ts).toLocaleDateString()
}

// Group flat message list into threads keyed by (from_number + campaign_id)
function buildThreads(messages) {
  const map = new Map()
  for (const m of messages) {
    const key = `${m.from_number}__${m.campaign_id ?? 'none'}`
    if (!map.has(key)) {
      map.set(key, {
        key,
        from_number: m.from_number,
        from_name:   m.from_name,
        campaign_id:   m.campaign_id,
        campaign_name: m.campaign_name,
        client_name:   m.client_name,
        device_name:   m.device_name,
        device_id:     m.device_id,
        messages: [],
        latest_at: m.received_at,
      })
    }
    const t = map.get(key)
    t.messages.push(m)
    if (new Date(m.received_at) > new Date(t.latest_at)) {
      t.latest_at = m.received_at
      t.from_name   = m.from_name || t.from_name
      t.campaign_name = m.campaign_name || t.campaign_name
      t.client_name   = m.client_name   || t.client_name
      t.device_name   = m.device_name   || t.device_name
    }
  }
  // messages within each thread in chronological order (oldest first)
  for (const t of map.values()) {
    t.messages.sort((a, b) => new Date(a.received_at) - new Date(b.received_at))
  }
  // threads sorted by most recent first
  return [...map.values()].sort((a, b) => new Date(b.latest_at) - new Date(a.latest_at))
}

export default function ReceivedMessages() {
  const [messages, setMessages]         = useState([])
  const [loading, setLoading]           = useState(true)
  const [search, setSearch]             = useState('')
  const [deviceId, setDeviceId]         = useState('')
  const [filterClient, setFilterClient] = useState('')
  const [filterCampaign, setFilterCampaign] = useState('')
  const [devices, setDevices]           = useState([])
  const [clients, setClients]           = useState([])
  const [campaigns, setCampaigns]       = useState([])
  const [replyTarget, setReplyTarget]   = useState(null)
  const [replyText, setReplyText]       = useState('')
  const [replying, setReplying]         = useState(false)
  const [expandedKeys, setExpandedKeys] = useState(new Set())
  const { subscribe } = useSSE()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ limit: '500', campaign_replies_only: '1' })
      if (search)         params.set('search',      search)
      if (deviceId)       params.set('device_id',   deviceId)
      if (filterClient)   params.set('client_id',   filterClient)
      if (filterCampaign) params.set('campaign_id', filterCampaign)
      const [msgs, devs, cl, camps] = await Promise.all([
        api(`/api/messages/received?${params}`),
        api('/api/devices'),
        api('/api/clients'),
        api('/api/campaigns'),
      ])
      setMessages(msgs.messages)
      setDevices(devs)
      setClients(cl)
      setCampaigns(camps)
    } catch (e) { console.error(e) }
    finally { setLoading(false) }
  }, [search, deviceId, filterClient, filterCampaign])

  useEffect(() => {
    load()
    const unsub = subscribe('new_message', (ev) => {
      if (!ev.campaignId) return
      setMessages((p) => [{
        id: Date.now(), device_id: ev.deviceId, from_number: ev.from, from_name: ev.name,
        message_text: ev.text, received_at: ev.time, device_name: `Device ${ev.deviceId}`,
        campaign_id: ev.campaignId || null, campaign_name: null, client_name: null,
      }, ...p].slice(0, 500))
    })
    return unsub
  }, [load, subscribe])

  function toggleExpand(key) {
    setExpandedKeys((prev) => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  async function handleReply() {
    if (!replyTarget || !replyText.trim()) return
    setReplying(true)
    try {
      await api('/api/messages/reply', {
        method: 'POST',
        body: JSON.stringify({ device_id: replyTarget.device_id, to_number: replyTarget.from_number, message_text: replyText }),
      })
      setReplyTarget(null)
      setReplyText('')
    } catch (e) { alert('Reply failed: ' + e.message) }
    finally { setReplying(false) }
  }

  async function handleDelete(id) {
    await api(`/api/messages/received/${id}`, { method: 'DELETE' })
    setMessages((p) => p.filter((m) => m.id !== id))
  }

  const threads = buildThreads(messages)
  const totalThreads  = threads.length
  const totalMessages = messages.length

  return (
    <div className="space-y-5 fade-in">
      <div className="page-header">
        <div>
          <h1 className="page-title">Received Messages</h1>
          <p className="page-subtitle">
            {totalThreads} thread{totalThreads !== 1 ? 's' : ''}
            {totalMessages !== totalThreads && ` · ${totalMessages} total replies`}
          </p>
        </div>
        <button onClick={load} className="btn-secondary"><RefreshCw size={14} />Refresh</button>
      </div>

      {/* Filters */}
      <div className="flex gap-2.5 flex-wrap">
        <div className="relative flex-1 min-w-48">
          <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" placeholder="Search messages…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="input w-40" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
          <option value="">All Devices</option>
          {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        {clients.length > 0 && (
          <select className="input w-40" value={filterClient} onChange={(e) => { setFilterClient(e.target.value); setFilterCampaign('') }}>
            <option value="">All Clients</option>
            {clients.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
          </select>
        )}
        <select className="input w-44" value={filterCampaign} onChange={(e) => setFilterCampaign(e.target.value)}>
          <option value="">All Campaigns</option>
          {campaigns.filter((c) => !filterClient || String(c.client_id) === filterClient)
            .map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-48"><div className="spinner" /></div>
      ) : threads.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mb-4">
              <Inbox size={28} className="text-slate-300" />
            </div>
            <p className="text-slate-600 font-semibold mb-1">No messages yet</p>
            <p className="text-slate-400 text-sm">Received messages will appear here in real-time.</p>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {threads.map((t) => {
            const isExpanded = expandedKeys.has(t.key)
            const latest = t.messages[t.messages.length - 1]
            const hasMultiple = t.messages.length > 1

            return (
              <div key={t.key} className="card border-l-[3px] border-l-blue-400 overflow-hidden">
                {/* Thread header */}
                <div className="p-4 flex gap-4 items-start">
                  {/* Avatar with message count badge */}
                  <div className="relative flex-shrink-0">
                    <div className="w-10 h-10 rounded-2xl bg-[#25D366]/10 flex items-center justify-center text-[#25D366] font-bold text-sm">
                      {(t.from_name || t.from_number || '?')[0].toUpperCase()}
                    </div>
                    {hasMultiple && (
                      <span className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-blue-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                        {t.messages.length}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span className="font-bold text-slate-800 text-sm">{t.from_name || 'Unknown'}</span>
                      <span className="font-mono text-xs text-slate-400">{t.from_number}</span>
                      <span className="ml-auto text-xs text-slate-400 shrink-0">{relativeTime(t.latest_at)}</span>
                    </div>

                    {/* Latest message preview */}
                    <p className="text-sm text-slate-700 mb-2.5 leading-relaxed">
                      {latest.message_text || <em className="text-slate-400">Media message</em>}
                    </p>

                    {/* Tags + actions */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="badge-gray">{t.device_name || `Device ${t.device_id}`}</span>
                      {t.campaign_name && (
                        <span className="badge-blue"><Megaphone size={10} />{t.campaign_name}</span>
                      )}
                      {t.campaign_id && !t.campaign_name && (
                        <span className="badge-blue"><MessageCircle size={10} />Campaign Reply</span>
                      )}
                      {t.client_name && (
                        <span className="badge-purple"><Building2 size={10} />{t.client_name}</span>
                      )}

                      <div className="ml-auto flex items-center gap-2">
                        {hasMultiple && (
                          <button
                            onClick={() => toggleExpand(t.key)}
                            className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 font-medium transition-colors"
                          >
                            {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                            {isExpanded ? 'Hide' : `${t.messages.length} replies`}
                          </button>
                        )}
                        <button
                          onClick={() => setReplyTarget(latest)}
                          className="flex items-center gap-1.5 text-xs text-[#25D366] hover:text-[#1aab50] font-semibold transition-colors"
                        >
                          <Send size={11} />Reply
                        </button>
                        <button onClick={() => handleDelete(latest.id)} className="p-1 text-red-300 hover:text-red-500 transition-colors">
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Expanded thread: all messages in chronological order */}
                {isExpanded && (
                  <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-3 space-y-2">
                    {t.messages.map((m, i) => (
                      <div key={m.id} className="flex gap-3 items-start">
                        <div className="w-1.5 h-1.5 rounded-full bg-blue-300 mt-2 flex-shrink-0" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="text-sm text-slate-700 leading-relaxed flex-1">
                              {m.message_text || <em className="text-slate-400">Media</em>}
                            </p>
                            <span className="text-[10px] text-slate-400 shrink-0">{relativeTime(m.received_at)}</span>
                            <button onClick={() => handleDelete(m.id)} className="p-0.5 text-red-200 hover:text-red-400 transition-colors flex-shrink-0">
                              <Trash2 size={11} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Reply modal */}
      {replyTarget && (
        <div className="modal-backdrop" onClick={() => setReplyTarget(null)}>
          <div className="modal-box p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-bold text-slate-900">Reply to {replyTarget.from_name || replyTarget.from_number}</h3>
              <button onClick={() => setReplyTarget(null)} className="p-2 hover:bg-slate-100 rounded-xl text-slate-400 transition-colors">
                <X size={16} />
              </button>
            </div>
            {replyTarget.campaign_name && (
              <div className="flex items-center gap-2 mb-4 text-xs text-blue-700 bg-blue-50 rounded-xl px-3 py-2 border border-blue-100">
                <Megaphone size={11} />Campaign reply: <strong>{replyTarget.campaign_name}</strong>
                {replyTarget.client_name && <><Building2 size={11} className="ml-1" />{replyTarget.client_name}</>}
              </div>
            )}
            <div className="p-3.5 bg-slate-50 rounded-2xl mb-4 border border-slate-100">
              <p className="text-xs text-slate-400 mb-1 font-semibold uppercase tracking-wide">Original</p>
              <p className="text-sm text-slate-700 leading-relaxed">{replyTarget.message_text}</p>
            </div>
            <textarea
              className="input resize-none mb-4"
              rows={4}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="Type your reply…"
              autoFocus
            />
            <div className="flex gap-2">
              <button onClick={handleReply} disabled={replying || !replyText.trim()} className="btn-primary flex-1">
                {replying ? <><span className="spinner-sm" />Sending…</> : <><Send size={14} />Send Reply</>}
              </button>
              <button onClick={() => setReplyTarget(null)} className="btn-secondary">Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
