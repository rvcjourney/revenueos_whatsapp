import React from 'react'

const SCHEMES = {
  green:  { ring: 'ring-emerald-100', icon: 'bg-emerald-50 text-emerald-600', bar: 'bg-emerald-500' },
  blue:   { ring: 'ring-blue-100',   icon: 'bg-blue-50 text-blue-600',       bar: 'bg-blue-500' },
  amber:  { ring: 'ring-amber-100',  icon: 'bg-amber-50 text-amber-600',     bar: 'bg-amber-500' },
  red:    { ring: 'ring-red-100',    icon: 'bg-red-50 text-red-500',         bar: 'bg-red-500' },
  purple: { ring: 'ring-purple-100', icon: 'bg-purple-50 text-purple-600',   bar: 'bg-purple-500' },
  gray:   { ring: 'ring-slate-100',  icon: 'bg-slate-100 text-slate-500',    bar: 'bg-slate-400' },
  teal:   { ring: 'ring-teal-100',   icon: 'bg-teal-50 text-teal-600',       bar: 'bg-teal-500' },
}

export default function StatCard({ title, value, icon: Icon, color = 'green', subtitle, onClick }) {
  const s = SCHEMES[color] || SCHEMES.green
  return (
    <div
      onClick={onClick}
      className={`bg-white rounded-2xl border border-slate-100 p-4 ring-1 ${s.ring}
        ${onClick ? 'cursor-pointer hover:shadow-md hover:-translate-y-0.5 active:translate-y-0' : ''}
        transition-all duration-150 group overflow-hidden relative`}
    >
      {/* Accent bar */}
      <div className={`absolute top-0 left-0 right-0 h-0.5 ${s.bar} opacity-60`} />

      <div className="flex items-start justify-between gap-2 mt-1">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider truncate">{title}</p>
          <p className="text-3xl font-extrabold text-slate-900 mt-1.5 leading-none tabular-nums">{value ?? '—'}</p>
          {subtitle && <p className="text-xs text-slate-400 mt-1.5">{subtitle}</p>}
        </div>
        <div className={`${s.icon} p-2.5 rounded-xl flex-shrink-0`}>
          <Icon size={18} />
        </div>
      </div>
    </div>
  )
}
