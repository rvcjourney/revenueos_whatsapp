import React, { useState, useEffect } from 'react'
import {
  BarChart2, TrendingUp, RefreshCw, Send, CheckCheck,
  Eye, XCircle, Loader2, Calendar,
} from 'lucide-react'
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend, Cell,
} from 'recharts'
import { api } from '../App'

const COLORS = {
  sent:      '#25D366',
  delivered: '#3B82F6',
  read:      '#8B5CF6',
  failed:    '#EF4444',
}

function KpiCard({ icon: Icon, label, value, sub, color = 'green' }) {
  const colors = {
    green:  'bg-emerald-50 border-emerald-100 text-emerald-600',
    blue:   'bg-blue-50 border-blue-100 text-blue-600',
    purple: 'bg-purple-50 border-purple-100 text-purple-600',
    red:    'bg-red-50 border-red-100 text-red-600',
    amber:  'bg-amber-50 border-amber-100 text-amber-600',
  }
  return (
    <div className={`card p-4 border ${colors[color]}`}>
      <div className="flex items-center gap-3">
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 ${colors[color]}`}>
          <Icon size={16} />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold opacity-70 truncate">{label}</p>
          <p className="text-2xl font-extrabold tabular-nums">{value ?? '—'}</p>
          {sub && <p className="text-xs opacity-60">{sub}</p>}
        </div>
      </div>
    </div>
  )
}

function FunnelBar({ label, count, max, color, pct }) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-xs text-slate-500 w-20 text-right flex-shrink-0">{label}</span>
      <div className="flex-1 h-7 bg-slate-100 rounded-xl overflow-hidden">
        <div
          className="h-7 rounded-xl flex items-center justify-end pr-3 transition-all duration-500"
          style={{ width: `${Math.max(2, pct)}%`, backgroundColor: color }}
        >
          <span className="text-white text-xs font-bold">{count?.toLocaleString()}</span>
        </div>
      </div>
      <span className="text-xs text-slate-400 w-12 flex-shrink-0">{pct.toFixed(1)}%</span>
    </div>
  )
}

export default function Analytics() {
  const [data, setData]     = useState(null)
  const [loading, setLoading] = useState(true)
  const [days, setDays]     = useState(30)

  const load = async (d = days) => {
    setLoading(true)
    try { setData(await api(`/api/analytics?days=${d}`)) }
    catch {}
    finally { setLoading(false) }
  }

  useEffect(() => { load(days) }, [days])

  const { summary = {}, chartData = [], categoryBreakdown = [], topCampaigns = [] } = data || {}

  const totalSent      = summary.totalSent      || 0
  const totalDelivered = summary.totalDelivered || 0
  const totalRead      = summary.totalRead      || 0
  const totalFailed    = summary.totalFailed    || 0

  const deliveryRate = totalSent > 0 ? ((totalDelivered / totalSent) * 100).toFixed(1) : '0.0'
  const readRate     = totalDelivered > 0 ? ((totalRead / totalDelivered) * 100).toFixed(1) : '0.0'
  const failRate     = totalSent > 0 ? ((totalFailed / totalSent) * 100).toFixed(1) : '0.0'

  const funnelMax = totalSent || 1
  const funnel = [
    { label: 'Sent',      count: totalSent,      pct: 100,                                    color: COLORS.sent },
    { label: 'Delivered', count: totalDelivered, pct: (totalDelivered / funnelMax) * 100,    color: COLORS.delivered },
    { label: 'Read',      count: totalRead,      pct: (totalRead / funnelMax) * 100,         color: COLORS.read },
    { label: 'Failed',    count: totalFailed,    pct: (totalFailed / funnelMax) * 100,       color: COLORS.failed },
  ]

  return (
    <div className="space-y-6 fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-title">Analytics</h1>
          <p className="page-subtitle">Delivery funnel and read rates</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex gap-1 bg-slate-100 rounded-xl p-1">
            {[7, 14, 30].map((d) => (
              <button
                key={d}
                onClick={() => setDays(d)}
                className={`text-xs px-3 py-1.5 rounded-lg font-semibold transition-all ${
                  days === d ? 'bg-white shadow-sm text-slate-800' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>
          <button onClick={() => load(days)} className="btn-secondary">
            <RefreshCw size={14} />Refresh
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-32">
          <div className="text-center">
            <Loader2 size={32} className="animate-spin text-[#25D366] mx-auto mb-3" />
            <p className="text-slate-400 text-sm">Loading analytics…</p>
          </div>
        </div>
      ) : (
        <>
          {/* KPI row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard icon={Send}       label="Total Sent"     value={totalSent.toLocaleString()}      color="green" />
            <KpiCard icon={CheckCheck} label="Delivered"      value={totalDelivered.toLocaleString()} sub={`${deliveryRate}% rate`} color="blue" />
            <KpiCard icon={Eye}        label="Read"           value={totalRead.toLocaleString()}      sub={`${readRate}% of delivered`} color="purple" />
            <KpiCard icon={XCircle}    label="Failed"         value={totalFailed.toLocaleString()}    sub={`${failRate}% rate`} color="red" />
          </div>

          {/* Delivery Funnel + Message Types */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="card p-5">
              <h3 className="section-title mb-5"><TrendingUp size={15} className="text-[#25D366]" />Delivery Funnel</h3>
              <div className="space-y-3">
                {funnel.map((f) => (
                  <FunnelBar key={f.label} {...f} max={funnelMax} />
                ))}
              </div>
            </div>

            <div className="card p-5">
              <h3 className="section-title mb-5"><BarChart2 size={15} className="text-[#25D366]" />Messages by Type</h3>
              {categoryBreakdown.length === 0 ? (
                <div className="empty-state py-8 text-sm">No messages in this period.</div>
              ) : (
                <ResponsiveContainer width="100%" height={180}>
                  <BarChart data={categoryBreakdown} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{ fontSize: 12, borderRadius: 12, border: '1px solid #E2E8F0' }}
                    />
                    <Bar dataKey="count" name="Messages" fill="#25D366" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Daily chart */}
          {chartData.length > 0 && (
            <div className="card p-5">
              <h3 className="section-title mb-5"><BarChart2 size={15} className="text-[#25D366]" />{days}-Day Message Activity</h3>
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart data={chartData} margin={{ top: 5, right: 5, bottom: 0, left: -15 }}>
                  <defs>
                    {Object.entries(COLORS).map(([k, c]) => (
                      <linearGradient key={k} id={`g_${k}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%"  stopColor={c} stopOpacity={0.2} />
                        <stop offset="95%" stopColor={c} stopOpacity={0} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" />
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 12, border: '1px solid #E2E8F0' }} />
                  <Legend wrapperStyle={{ fontSize: 11, paddingTop: 12 }} />
                  <Area type="monotone" dataKey="sent"      name="Sent"      stroke={COLORS.sent}      strokeWidth={2} fill={`url(#g_sent)`}      dot={false} />
                  <Area type="monotone" dataKey="delivered" name="Delivered" stroke={COLORS.delivered} strokeWidth={2} fill={`url(#g_delivered)`} dot={false} />
                  <Area type="monotone" dataKey="read"      name="Read"      stroke={COLORS.read}      strokeWidth={2} fill={`url(#g_read)`}      dot={false} />
                  <Area type="monotone" dataKey="failed"    name="Failed"    stroke={COLORS.failed}    strokeWidth={2} fill={`url(#g_failed)`}    dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Top campaigns */}
          {topCampaigns.length > 0 && (
            <div className="card overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100">
                <h3 className="section-title mb-0"><Send size={15} className="text-[#25D366]" />Top Campaigns — {days} days</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-slate-50">
                      <th className="table-header text-left">Campaign</th>
                      <th className="table-header text-center">Sent</th>
                      <th className="table-header text-center">Delivered</th>
                      <th className="table-header text-center">Read</th>
                      <th className="table-header text-center">Delivery %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topCampaigns.map((c) => {
                      const delPct = c.sent > 0 ? Math.round((c.delivered / c.sent) * 100) : 0
                      return (
                        <tr key={c.id} className="table-row">
                          <td className="table-cell font-medium text-slate-800 text-sm">{c.name}</td>
                          <td className="table-cell text-center font-semibold text-emerald-600 text-sm">{c.sent}</td>
                          <td className="table-cell text-center text-blue-600 text-sm">{c.delivered || 0}</td>
                          <td className="table-cell text-center text-purple-600 text-sm">{c.read || 0}</td>
                          <td className="table-cell">
                            <div className="flex items-center gap-2 justify-center">
                              <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div className="h-1.5 bg-blue-500 rounded-full" style={{ width: `${Math.min(delPct, 100)}%` }} />
                              </div>
                              <span className="text-xs text-slate-500 w-8">{delPct}%</span>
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
        </>
      )}
    </div>
  )
}
