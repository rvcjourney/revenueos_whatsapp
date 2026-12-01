import React, { useState, useEffect } from 'react'
import { BarChart2, Download, RefreshCw, Building2, MessageCircle, X, TrendingUp, CheckCheck, Eye } from 'lucide-react'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import { api, API_URL, authHeaders } from '../App'
import { META_API } from '../features'
import { useNavigate, useLocation } from 'react-router-dom'


function StatusBar({ label, count, total, color }) {
  const pct = total ? Math.round((count / total) * 100) : 0
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs">
        <span className="text-slate-500 font-medium">{label}</span>
        <span className="font-bold text-slate-700">{count} <span className="text-slate-400 font-normal">({pct}%)</span></span>
      </div>
      <div className="progress-track">
        <div className={`h-1.5 rounded-full ${color} transition-all duration-500`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function StatusBadge({ status }) {
  const m = { completed: 'badge-blue', running: 'badge-green', paused: 'badge-amber', draft: 'badge-gray', cancelled: 'badge-red', failed: 'badge-red' }
  return <span className={m[status] || 'badge-gray'}>{status}</span>
}

export default function Reports() {
  const [tab, setTab] = useState('overview')
  const [summary, setSummary] = useState(null)
  const [campaigns, setCampaigns] = useState([])
  const [chartData, setChartData] = useState([])
  const [clients, setClients] = useState([])
  const [clientReplies, setClientReplies] = useState([])
  const [recentReplies, setRecentReplies] = useState([])
  const [loading, setLoading] = useState(true)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [filterClient, setFilterClient] = useState('')
  const [selected, setSelected] = useState(null)
  const [campaignReport, setCampaignReport] = useState(null)
  const navigate = useNavigate()
  const location = useLocation()

  const load = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (dateFrom) params.set('from', dateFrom)
      if (dateTo) params.set('to', dateTo)
      if (filterClient) params.set('client_id', filterClient)
      const [s, c, cl, cr] = await Promise.all([
        api(`/api/reports/summary?${params}`),
        api('/api/reports/daily?days=14'),
        api('/api/clients'),
        api('/api/reports/client-replies'),
      ])
      setSummary(s.summary)
      setCampaigns(s.campaigns)
      setChartData(c)
      setClients(cl)
      setClientReplies(cr.clientReplies || [])
      setRecentReplies(cr.recentReplies || [])
    } catch (e) { console.error(e) }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  // Auto-open campaign report if navigated from Dashboard with ?campaign=id
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const campaignId = params.get('campaign')
    if (campaignId) {
      loadCampaignReport(parseInt(campaignId))
      navigate('/reports', { replace: true })
    }
  }, [location.search]) // eslint-disable-line

  async function loadCampaignReport(id) {
    setSelected(id)
    try {
      setCampaignReport(await api(`/api/reports/campaign/${id}`))
    } catch (e) { alert(e.message) }
  }

  const sMap = Object.fromEntries((summary || []).map((r) => [r.status, r.count]))
  const total = Object.values(sMap).reduce((a, b) => a + b, 0)

  return (
    <div className="space-y-5 fade-in">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Reports</h1>
          <p className="page-subtitle">Message delivery analytics</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex gap-1.5 bg-slate-100 p-1 rounded-xl">
            {[['overview', 'Overview'], ['client-replies', 'Client Replies']].map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`text-sm px-3 py-1.5 rounded-lg font-medium transition-all ${
                  tab === key ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {label}
              </button>
            ))}
            {META_API && (
            <button
              onClick={() => navigate('/analytics')}
              className="text-sm px-3 py-1.5 rounded-lg font-medium text-[#25D366] hover:bg-white transition-all flex items-center gap-1"
            >
              <TrendingUp size={13} />Delivery Analytics
            </button>
            )}
          </div>
          <button onClick={load} className="btn-secondary"><RefreshCw size={14} />Refresh</button>
        </div>
      </div>

      {/* Filters */}
      <div className="card p-4 flex gap-3 items-end flex-wrap">
        <div>
          <label className="label">From</label>
          <input type="date" className="input" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        </div>
        <div>
          <label className="label">To</label>
          <input type="date" className="input" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        </div>
        {clients.length > 0 && (
          <div>
            <label className="label">Client</label>
            <select className="input w-44" value={filterClient} onChange={(e) => setFilterClient(e.target.value)}>
              <option value="">All Clients</option>
              {clients.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
            </select>
          </div>
        )}
        <button onClick={load} className="btn-primary">Apply</button>
        <button onClick={() => { setDateFrom(''); setDateTo(''); setFilterClient('') }} className="btn-secondary">Clear</button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-48"><div className="spinner" /></div>
      ) : tab === 'client-replies' ? (
        <div className="space-y-5">
          <div className="card overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100">
              <h3 className="section-title mb-0"><Building2 size={16} className="text-[#25D366]" />Client-wise Reply Summary</h3>
            </div>
            {clientReplies.length === 0 ? (
              <div className="empty-state py-12">
                <Building2 size={32} className="text-slate-200 mb-2" />
                <p className="text-slate-400 text-sm">No client data yet. Add clients and run campaigns.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/50">
                      <th className="table-header text-left">Client</th>
                      <th className="table-header text-center">Campaigns</th>
                      <th className="table-header text-center">Sent</th>
                      <th className="table-header text-center">Replies</th>
                      <th className="table-header text-center">Reply Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {clientReplies.map((cl) => {
                      const rate = cl.sent > 0 ? Math.round((cl.replies / cl.sent) * 100) : 0
                      return (
                        <tr key={cl.id} className="table-row">
                          <td className="table-cell">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-xl bg-[#25D366]/10 flex items-center justify-center flex-shrink-0">
                                <Building2 size={13} className="text-[#25D366]" />
                              </div>
                              <span className="font-semibold text-slate-800">{cl.client_name}</span>
                            </div>
                          </td>
                          <td className="table-cell text-center text-slate-500">{cl.campaigns}</td>
                          <td className="table-cell text-center font-bold text-emerald-600">{cl.sent}</td>
                          <td className="table-cell text-center font-bold text-blue-600">{cl.replies}</td>
                          <td className="table-cell">
                            <div className="flex items-center gap-2.5 justify-center">
                              <div className="w-24 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div className="h-1.5 bg-[#25D366] rounded-full" style={{ width: `${Math.min(rate, 100)}%` }} />
                              </div>
                              <span className="text-xs font-bold text-slate-600 w-8">{rate}%</span>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {recentReplies.length > 0 && (
            <div className="card p-5">
              <h3 className="section-title mb-4"><MessageCircle size={16} className="text-blue-500" />Recent Campaign Replies</h3>
              <div className="space-y-2">
                {recentReplies.map((r) => (
                  <div key={r.id} className="flex items-start gap-3 p-3 bg-slate-50 rounded-2xl">
                    <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0 text-blue-600 font-bold text-xs">
                      {(r.from_name || r.from_number || '?')[0].toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-slate-800 text-sm">{r.from_name || r.from_number}</span>
                        <span className="badge-blue">{r.campaign_name}</span>
                        {r.client_name && <span className="badge-purple"><Building2 size={9} />{r.client_name}</span>}
                        <span className="ml-auto text-xs text-slate-400">{new Date(r.received_at).toLocaleString()}</span>
                      </div>
                      <p className="text-sm text-slate-500 mt-0.5 truncate">{r.message_text || '(media)'}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              ['Sent', sMap.sent || 0, 'text-emerald-600', 'bg-emerald-50'],
              ['Failed', (sMap.failed || 0) + (sMap.invalid || 0), 'text-red-500', 'bg-red-50'],
              ['Pending', sMap.pending || 0, 'text-amber-500', 'bg-amber-50'],
              ['Not on WA', sMap.not_whatsapp || 0, 'text-orange-500', 'bg-orange-50'],
            ].map(([l, v, tc, bg]) => (
              <div key={l} className={`card p-5 text-center ${bg} border-0`}>
                <p className={`text-4xl font-extrabold ${tc} tabular-nums`}>{v}</p>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mt-2">{l}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Delivery Breakdown */}
            <div className="card p-5 space-y-4">
              <h3 className="section-title"><TrendingUp size={16} className="text-slate-400" />Delivery Breakdown</h3>
              <StatusBar label="Sent" count={sMap.sent || 0} total={total} color="bg-emerald-400" />
              <StatusBar label="Failed" count={sMap.failed || 0} total={total} color="bg-red-400" />
              <StatusBar label="Pending" count={sMap.pending || 0} total={total} color="bg-amber-400" />
              <StatusBar label="Not WhatsApp" count={sMap.not_whatsapp || 0} total={total} color="bg-orange-400" />
              <StatusBar label="Invalid" count={sMap.invalid || 0} total={total} color="bg-slate-300" />
              <StatusBar label="Cancelled" count={sMap.cancelled || 0} total={total} color="bg-slate-200" />
            </div>

            {/* 14-day chart */}
            <div className="card p-5">
              <h3 className="section-title mb-4"><BarChart2 size={16} className="text-slate-400" />14-Day Activity</h3>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={chartData} margin={{ top: 5, right: 5, bottom: 0, left: -15 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" />
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 12, border: '1px solid #E2E8F0', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' }} />
                  <Legend wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
                  <Bar dataKey="sent" name="Sent" fill="#25D366" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="failed" name="Failed" fill="#ef4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Campaign Table */}
          <div className="card overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100">
              <h3 className="section-title mb-0"><BarChart2 size={16} className="text-slate-400" />Per Campaign Report</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/50">
                    <th className="table-header text-left">Campaign</th>
                    <th className="table-header text-left">Client</th>
                    <th className="table-header text-center">Total</th>
                    <th className="table-header text-center">Sent</th>
                    <th className="table-header text-center">Failed</th>
                    <th className="table-header text-center">Replies</th>
                    <th className="table-header text-center">Reply %</th>
                    <th className="table-header">Status</th>
                    <th className="table-header">Export</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => (
                    <tr key={c.id} className="table-row cursor-pointer" onClick={() => loadCampaignReport(c.id)}>
                      <td className="table-cell font-semibold text-slate-800">{c.name}</td>
                      <td className="table-cell">
                        {c.client_name ? <span className="badge-blue">{c.client_name}</span> : <span className="text-slate-300 text-xs">—</span>}
                      </td>
                      <td className="table-cell text-center text-slate-500">{c.total_contacts}</td>
                      <td className="table-cell text-center font-bold text-emerald-600">{c.sent}</td>
                      <td className="table-cell text-center text-red-500">{c.failed}</td>
                      <td className="table-cell text-center font-bold text-blue-600">{c.replies || 0}</td>
                      <td className="table-cell text-center text-slate-500 text-xs font-bold">
                        {c.sent > 0 ? `${Math.round(((c.replies || 0) / c.sent) * 100)}%` : '—'}
                      </td>
                      <td className="table-cell"><StatusBadge status={c.status} /></td>
                      <td className="table-cell">
                        <button
                          onClick={async (e) => {
                            e.stopPropagation()
                            const res = await fetch(`${API_URL}/api/reports/export/${c.id}`, { headers: authHeaders() })
                            const blob = await res.blob()
                            const a = document.createElement('a'); a.href = URL.createObjectURL(blob)
                            a.download = `campaign-${c.id}.csv`; a.click()
                          }}
                          className="flex items-center gap-1 text-[#25D366] hover:underline text-xs font-semibold"
                        >
                          <Download size={12} />CSV
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Campaign detail modal */}
      {selected && campaignReport && (
        <div className="modal-backdrop" onClick={() => { setSelected(null); setCampaignReport(null) }}>
          <div className="modal-box max-w-2xl max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between p-6 border-b border-slate-100">
              <h3 className="font-bold text-slate-900 text-lg">{campaignReport.campaign.name} — Detail</h3>
              <button onClick={() => { setSelected(null); setCampaignReport(null) }} className="p-2 hover:bg-slate-100 rounded-xl text-slate-400 transition-colors">
                <X size={16} />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-4 gap-3">
                {[
                  ['Sent', campaignReport.stats.sent || 0, 'text-emerald-600'],
                  ['Failed', campaignReport.stats.failed || 0, 'text-red-500'],
                  ['Replies', campaignReport.stats.replies || 0, 'text-blue-600'],
                  ['Not WA', campaignReport.stats.not_whatsapp || 0, 'text-orange-500'],
                ].map(([l, v, cl]) => (
                  <div key={l} className="text-center p-3.5 bg-slate-50 rounded-2xl">
                    <p className={`text-2xl font-extrabold ${cl} tabular-nums`}>{v}</p>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wide mt-1">{l}</p>
                  </div>
                ))}
              </div>
              {(campaignReport.stats.sent || 0) > 0 && (
                <div className="p-3 bg-blue-50 rounded-2xl flex items-center justify-between border border-blue-100">
                  <span className="text-slate-600 text-sm font-medium">Reply Rate</span>
                  <span className="font-extrabold text-blue-700 text-xl">
                    {Math.round(((campaignReport.stats.replies || 0) / campaignReport.stats.sent) * 100)}%
                  </span>
                </div>
              )}
              {campaignReport.replies?.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">Replies Received</p>
                  <div className="space-y-1.5 max-h-32 overflow-y-auto">
                    {campaignReport.replies.slice(0, 8).map((r) => (
                      <div key={r.id} className="flex gap-2 text-xs p-2 bg-slate-50 rounded-xl">
                        <span className="font-mono text-slate-600 font-semibold">{r.from_number}</span>
                        <span className="text-slate-500 flex-1 truncate">{r.message_text || '(media)'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="overflow-y-auto max-h-64 rounded-xl border border-slate-100">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-white border-b border-slate-100">
                    <tr className="text-left">
                      <th className="px-3 py-2 font-bold text-slate-400 uppercase tracking-wide">Phone</th>
                      <th className="px-3 py-2 font-bold text-slate-400 uppercase tracking-wide">Status</th>
                      <th className="px-3 py-2 font-bold text-slate-400 uppercase tracking-wide">Error</th>
                    </tr>
                  </thead>
                  <tbody>
                    {campaignReport.messages.map((m) => (
                      <tr key={m.id} className="border-b border-slate-50 hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono text-slate-700">{m.phone_number}</td>
                        <td className="px-3 py-2">
                          <span className={m.status === 'sent' ? 'badge-green' : m.status === 'pending' ? 'badge-amber' : 'badge-red'}>{m.status}</span>
                        </td>
                        <td className="px-3 py-2 text-slate-400 truncate max-w-32">{m.error_reason || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
