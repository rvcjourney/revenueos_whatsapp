import React, { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Smartphone, Send, Clock, MessageSquare, FileText,
  Megaphone, AlertCircle, PhoneOff, XCircle, Ban,
  PauseCircle, UserX, Users, RefreshCw, Building2, MessageCircle,
  TrendingUp, Zap, Wifi, WifiOff, CheckCheck, Eye,
} from 'lucide-react'
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts'
import StatCard from '../components/StatCard'
import { api } from '../App'
import { META_API } from '../features'

function StatusBadge({ status }) {
  const map = {
    connected: 'badge-green', running: 'badge-green', completed: 'badge-blue',
    paused: 'badge-amber', draft: 'badge-gray', cancelled: 'badge-red',
    failed: 'badge-red', disconnected: 'badge-red',
  }
  return <span className={map[status] || 'badge-gray'}>{status}</span>
}

export default function Dashboard() {
  const [data, setData]         = useState(null)
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState(null)
  const [metaStats, setMetaStats] = useState(null)
  const navigate = useNavigate()

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const [d, ms] = await Promise.all([
        api('/api/dashboard'),
        META_API ? api('/api/analytics?days=30').catch(() => null) : null,
      ])
      setData(d)
      setMetaStats(ms)
    } catch (e) {
      console.error(e)
      setError(e.message || 'Failed to load dashboard data')
    } finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <div className="spinner mx-auto mb-3" />
          <p className="text-slate-400 text-sm">Loading dashboard…</p>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <AlertCircle size={40} className="text-red-400 mx-auto mb-3" />
          <p className="text-slate-700 font-semibold mb-1">Could not load dashboard</p>
          <p className="text-sm text-slate-400 mb-4">{error}</p>
          <button onClick={load} className="btn-primary text-xs px-4 py-2">
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      </div>
    )
  }

  const { stats = {}, devices = [], recentCampaigns = [], chartData = [], clientStats = [] } = data || {}

  const apiConfigured  = stats.apiConfigured  || false
  const mSent          = metaStats?.summary?.totalSent      || 0
  const mDelivered     = metaStats?.summary?.totalDelivered || 0
  const mRead          = metaStats?.summary?.totalRead      || 0
  const deliveryRate   = mSent > 0 ? ((mDelivered / mSent) * 100).toFixed(0) : '—'
  const readRate       = mDelivered > 0 ? ((mRead / mDelivered) * 100).toFixed(0) : '—'

  const primaryCards = [
    { title: 'Sent Today',       value: stats.sentToday,       icon: Send,          color: 'green',  path: '/reports' },
    { title: 'Replies Received', value: stats.totalReplies,    icon: MessageCircle, color: 'teal',   subtitle: `${stats.repliesReceivedToday || 0} today`, path: '/reports' },
    { title: 'Total Contacts',   value: stats.totalContacts,   icon: Users,         color: 'blue',   path: '/contacts' },
    { title: 'Total Campaigns',  value: stats.totalCampaigns,  icon: Megaphone,     color: 'purple', path: '/campaigns' },
  ]

  const secondaryCards = [
    { title: 'Pending Messages', value: stats.pendingMessages,  icon: Clock,       color: 'amber', path: '/campaigns' },
    { title: 'Total Clients',    value: stats.totalClients,     icon: Building2,   color: 'blue',  path: '/clients' },
    { title: 'Auto Reply Rules', value: stats.autoReplyRules,   icon: MessageSquare, color: 'teal', path: '/autoreply' },
    { title: 'Templates',        value: stats.templatesCount,   icon: FileText,    color: 'gray',  path: '/templates' },
    { title: 'Failed Messages',  value: stats.errorCount,       icon: AlertCircle, color: 'red',   path: '/reports' },
    { title: 'Unsubscribers',    value: stats.unsubscribers,    icon: UserX,       color: 'red',   path: '/unsubscribers' },
    { title: 'Paused Campaigns', value: stats.pausedCampaigns,  icon: PauseCircle, color: 'amber', path: '/campaigns' },
    { title: 'Devices Online',   value: stats.connectedDevices, icon: Smartphone,  color: 'green', subtitle: `of ${stats.totalDevices}`, path: '/devices' },
  ]

  return (
    <div className="space-y-6 fade-in">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-subtitle">Your WhatsApp marketing at a glance</p>
        </div>
        <button onClick={load} className="btn-secondary">
          <RefreshCw size={14} />Refresh
        </button>
      </div>

      {/* Meta API Status Bar */}
      {META_API && (
      <div
        onClick={() => navigate('/api-setup')}
        className={`card p-4 flex items-center gap-4 cursor-pointer hover:shadow-md transition-shadow ${
          apiConfigured ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'
        }`}
      >
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 ${
          apiConfigured ? 'bg-emerald-100' : 'bg-amber-100'
        }`}>
          {apiConfigured
            ? <Wifi size={16} className="text-emerald-600" />
            : <WifiOff size={16} className="text-amber-600" />}
        </div>
        <div className="flex-1">
          <p className={`text-xs font-bold ${apiConfigured ? 'text-emerald-800' : 'text-amber-800'}`}>
            {apiConfigured ? 'Meta WhatsApp API Connected' : 'Meta API Not Configured'}
          </p>
          <p className={`text-xs ${apiConfigured ? 'text-emerald-600' : 'text-amber-600'}`}>
            {apiConfigured ? 'Sending via WhatsApp Business Cloud API' : 'Click here to set up your Meta credentials'}
          </p>
        </div>
        {apiConfigured && metaStats && (
          <div className="flex items-center gap-6 text-center">
            <div>
              <p className="text-xs font-bold text-emerald-800 tabular-nums">{mSent.toLocaleString()}</p>
              <p className="text-[10px] text-emerald-600">Sent (30d)</p>
            </div>
            <div>
              <p className="text-xs font-bold text-blue-700 tabular-nums">{deliveryRate}%</p>
              <p className="text-[10px] text-blue-600">Delivered</p>
            </div>
            <div>
              <p className="text-xs font-bold text-purple-700 tabular-nums">{readRate}%</p>
              <p className="text-[10px] text-purple-600">Read</p>
            </div>
          </div>
        )}
      </div>
      )}

      {/* Primary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {primaryCards.map((card) => (
          <StatCard key={card.title} {...card} onClick={() => navigate(card.path)} />
        ))}
      </div>

      {/* Chart + Devices */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 card p-5">
          <div className="flex items-center justify-between mb-5">
            <h3 className="section-title mb-0"><TrendingUp size={16} className="text-[#25D366]" />7-Day Activity</h3>
            <span className="text-xs text-slate-400">Messages sent vs failed</span>
          </div>
          <ResponsiveContainer width="100%" height={200}>
            <AreaChart data={chartData} margin={{ top: 5, right: 5, bottom: 0, left: -15 }}>
              <defs>
                <linearGradient id="gSent" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#25D366" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#25D366" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gFail" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#ef4444" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={{ fontSize: 12, borderRadius: 12, border: '1px solid #E2E8F0', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' }} />
              <Legend wrapperStyle={{ fontSize: 12, paddingTop: 12 }} />
              <Area type="monotone" dataKey="sent" name="Sent" stroke="#25D366" strokeWidth={2} fill="url(#gSent)" dot={false} />
              <Area type="monotone" dataKey="failed" name="Failed" stroke="#ef4444" strokeWidth={2} fill="url(#gFail)" dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Devices panel */}
        <div className="card p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="section-title mb-0"><Smartphone size={16} className="text-slate-400" />Devices</h3>
            <button onClick={() => navigate('/devices')} className="text-xs text-[#25D366] hover:underline font-medium">Manage →</button>
          </div>
          {devices.length === 0 ? (
            <div className="empty-state py-8">
              <Smartphone size={36} className="text-slate-200 mb-3" />
              <p className="text-slate-400 text-sm mb-3">No devices connected</p>
              <button onClick={() => navigate('/devices')} className="btn-primary text-xs px-3 py-1.5">Add Device</button>
            </div>
          ) : (
            <div className="space-y-2">
              {devices.slice(0, 6).map((d) => (
                <div key={d.id} className="flex items-center justify-between p-2.5 rounded-xl hover:bg-slate-50 transition-colors">
                  <div className="flex items-center gap-2.5">
                    <div className={`w-2 h-2 rounded-full flex-shrink-0 ${d.status === 'connected' ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                    <div>
                      <p className="text-sm font-medium text-slate-800 truncate max-w-[110px]">{d.name}</p>
                      <p className="text-xs text-slate-400">{d.phone_number || 'Not scanned'}</p>
                    </div>
                  </div>
                  <StatusBadge status={d.status} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Secondary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
        {secondaryCards.map((card) => (
          <div
            key={card.title}
            onClick={() => navigate(card.path)}
            className="card-hover p-3.5 cursor-pointer"
          >
            <div className="flex items-center gap-2 mb-1.5">
              <card.icon size={14} className="text-slate-400" />
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider truncate">{card.title}</p>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 tabular-nums">{card.value ?? '—'}</p>
            {card.subtitle && <p className="text-[10px] text-slate-400 mt-0.5">{card.subtitle}</p>}
          </div>
        ))}
      </div>

      {/* Client Performance */}
      {clientStats.length > 0 && (
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
            <h3 className="section-title mb-0"><Building2 size={16} className="text-[#25D366]" />Client Performance</h3>
            <button onClick={() => navigate('/clients')} className="text-xs text-[#25D366] hover:underline font-medium">Manage →</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-50">
                  <th className="table-header text-left">Client</th>
                  <th className="table-header text-center">Campaigns</th>
                  <th className="table-header text-center">Sent</th>
                  <th className="table-header text-center">Replies</th>
                  <th className="table-header text-center">Reply Rate</th>
                </tr>
              </thead>
              <tbody>
                {clientStats.map((cl) => {
                  const rate = cl.sent > 0 ? Math.round((cl.replies / cl.sent) * 100) : 0
                  return (
                    <tr key={cl.id} className="table-row cursor-pointer" onClick={() => navigate('/reports')}>
                      <td className="table-cell">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-xl bg-[#25D366]/10 flex items-center justify-center flex-shrink-0">
                            <Building2 size={13} className="text-[#25D366]" />
                          </div>
                          <span className="font-semibold text-slate-800 text-sm">{cl.name}</span>
                        </div>
                      </td>
                      <td className="table-cell text-center text-slate-500 text-sm">{cl.campaigns}</td>
                      <td className="table-cell text-center font-semibold text-emerald-600 text-sm">{cl.sent}</td>
                      <td className="table-cell text-center font-semibold text-blue-600 text-sm">{cl.replies}</td>
                      <td className="table-cell">
                        <div className="flex items-center gap-2.5 justify-center">
                          <div className="w-20 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div className="h-1.5 bg-[#25D366] rounded-full" style={{ width: `${Math.min(rate, 100)}%` }} />
                          </div>
                          <span className="text-xs text-slate-500 font-medium w-8">{rate}%</span>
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

      {/* Recent Campaigns + Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 card overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
            <h3 className="section-title mb-0"><Megaphone size={16} className="text-slate-400" />Recent Campaigns</h3>
            <button onClick={() => navigate('/campaigns')} className="text-xs text-[#25D366] hover:underline font-medium">View All →</button>
          </div>
          {recentCampaigns.length === 0 ? (
            <div className="empty-state py-10">
              <Megaphone size={32} className="text-slate-200 mb-2" />
              <p className="text-slate-400 text-sm">No campaigns yet</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-slate-50">
                    <th className="table-header text-left">Campaign</th>
                    <th className="table-header text-left">Client</th>
                    <th className="table-header text-center">Sent</th>
                    <th className="table-header text-center">Replies</th>
                    <th className="table-header">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {recentCampaigns.map((c) => (
                    <tr key={c.id} className="table-row cursor-pointer" onClick={() => navigate(`/reports?campaign=${c.id}`)}>
                      <td className="table-cell font-medium text-slate-800">{c.name}</td>
                      <td className="table-cell">
                        {c.client_name
                          ? <span className="badge-blue">{c.client_name}</span>
                          : <span className="text-slate-300 text-xs">—</span>}
                      </td>
                      <td className="table-cell text-center font-semibold text-emerald-600">{c.sent_count}</td>
                      <td className="table-cell text-center font-semibold text-blue-600">{c.replied_count || 0}</td>
                      <td className="table-cell"><StatusBadge status={c.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Quick Actions */}
        <div className="card p-5">
          <h3 className="section-title"><Zap size={16} className="text-[#25D366]" />Quick Actions</h3>
          <div className="grid grid-cols-2 gap-2">
            {[
              { label: 'Bulk Send',    path: '/send',      primary: true },
              { label: 'New Campaign', path: '/campaigns', primary: true },
              { label: 'Add Client',   path: '/clients',   primary: false },
              { label: 'Import CSV',   path: '/contacts',  primary: false },
              { label: 'New Template', path: '/templates', primary: false },
              { label: 'Schedule',     path: '/scheduler', primary: false },
              { label: 'Reports',      path: '/reports',   primary: false },
              { label: 'Devices',      path: '/devices',   primary: false },
            ].map(({ label, path, primary }) => (
              <button
                key={label}
                onClick={() => navigate(path)}
                className={`text-sm py-2.5 rounded-xl font-medium transition-all ${
                  primary
                    ? 'bg-[#25D366] text-white hover:bg-[#20bc59]'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
