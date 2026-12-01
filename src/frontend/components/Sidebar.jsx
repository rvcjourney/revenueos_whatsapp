import React, { useState, useEffect } from 'react'
import { NavLink } from 'react-router-dom'
import {
  LayoutDashboard, Smartphone, Send, Users, FileText,
  Megaphone, MessageSquare, Star, Calendar,
  Filter, UserX, Image, BarChart2, Inbox, Settings,
  ChevronLeft, ChevronRight, Building2, MessageCircle,
  Zap, Wifi, LayoutTemplate, TrendingUp,
} from 'lucide-react'
import { META_API } from '../features'

const SECTIONS = [
  {
    label: 'Main',
    items: [
      { icon: LayoutDashboard, label: 'Dashboard', path: '/', end: true },
    ],
  },
  {
    label: 'Meta API',
    items: [
      { icon: Wifi,           label: 'API Setup',         path: '/api-setup' },
      { icon: LayoutTemplate, label: 'Template Manager',  path: '/template-manager' },
      { icon: TrendingUp,     label: 'Analytics',         path: '/analytics' },
    ],
  },
  {
    label: 'Messaging',
    items: [
      { icon: Send,          label: 'Send Message',    path: '/send' },
      { icon: Megaphone,     label: 'Campaigns',       path: '/campaigns' },
      { icon: Calendar,      label: 'Scheduler',       path: '/scheduler' },
      { icon: MessageSquare, label: 'Auto Reply',      path: '/autoreply' },
      { icon: Star,          label: 'Welcome Message', path: '/welcome' },
    ],
  },
  {
    label: 'Contacts',
    items: [
      { icon: Users,    label: 'Contacts',       path: '/contacts' },
      { icon: Building2,label: 'Clients',        path: '/clients' },
      { icon: UserX,    label: 'Unsubscribers',  path: '/unsubscribers' },
    ],
  },
  {
    label: 'Content',
    items: [
      { icon: FileText, label: 'Templates',     path: '/templates' },
      { icon: Image,    label: 'Media Library', path: '/media' },
    ],
  },
  {
    label: 'Tools',
    items: [
      { icon: Filter,    label: 'Number Filter', path: '/filter' },
      { icon: Inbox,     label: 'Received Msgs', path: '/received' },
      { icon: BarChart2, label: 'Reports',       path: '/reports' },
    ],
  },
]

const BOTTOM_ITEMS = [
  { icon: Smartphone, label: 'Devices',  path: '/devices' },
  { icon: Settings,   label: 'Settings', path: '/settings' },
]

export default function Sidebar({ appName = 'WAMarketer Pro', currentUser }) {
  const [collapsed, setCollapsed] = useState(false)
  const isAdmin = currentUser?.role === 'admin'

  // Ctrl+B toggles sidebar
  useEffect(() => {
    function handleKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'b') {
        e.preventDefault()
        setCollapsed((c) => !c)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [])

  return (
    <aside
      className={`bg-slate-950 flex flex-col h-screen flex-shrink-0 transition-all duration-200 border-r border-white/5 relative ${
        collapsed ? 'w-[62px]' : 'w-56'
      }`}
    >
      {/* Logo */}
      <div className="flex items-center gap-3 px-3 py-4 border-b border-white/5 h-[60px] flex-shrink-0">
        <div className="w-8 h-8 bg-[#25D366] rounded-xl flex items-center justify-center flex-shrink-0 shadow-lg shadow-[#25D366]/30">
          <Zap size={16} className="text-white" fill="white" />
        </div>
        {!collapsed && (
          <div className="overflow-hidden min-w-0">
            <div className="text-white font-bold text-sm leading-tight tracking-tight truncate">{appName}</div>
          </div>
        )}
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="ml-auto text-slate-600 hover:text-slate-300 transition-colors flex-shrink-0 p-1 rounded-lg hover:bg-white/5"
          title={collapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </div>

      {/* Floating expand arrow — visible when collapsed, sits on the edge */}
      {collapsed && (
        <button
          onClick={() => setCollapsed(false)}
          title="Expand sidebar (Ctrl+B)"
          className="absolute -right-3 top-1/2 -translate-y-1/2 w-6 h-6 bg-slate-800 border border-white/10 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-700 transition-all shadow-md z-10"
        >
          <ChevronRight size={12} />
        </button>
      )}

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto py-3 space-y-0.5 px-2">
        {SECTIONS.filter((s) => META_API || s.label !== 'Meta API').map((section) => (
          <div key={section.label} className="mb-1">
            {!collapsed && (
              <p className="text-[10px] font-bold text-slate-600 uppercase tracking-widest px-2 mb-1 mt-3 first:mt-0">
                {section.label}
              </p>
            )}
            {collapsed && <div className="border-t border-white/5 my-2 mx-1" />}
            {section.items.map(({ icon: Icon, label, path, end }) => (
              <NavLink
                key={path}
                to={path}
                end={end}
                title={collapsed ? label : undefined}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm transition-all duration-150 group relative ${
                    isActive
                      ? 'bg-[#25D366]/15 text-[#25D366] font-semibold'
                      : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                  } ${collapsed ? 'justify-center' : ''}`
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 bg-[#25D366] rounded-r-full" />
                    )}
                    <Icon size={16} className="flex-shrink-0" />
                    {!collapsed && <span className="truncate">{label}</span>}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      {/* Bottom items */}
      <div className="border-t border-white/5 px-2 py-3 space-y-0.5 flex-shrink-0">
        {BOTTOM_ITEMS.map(({ icon: Icon, label, path }) => (
          <NavLink
            key={path}
            to={path}
            title={collapsed ? label : undefined}
            className={({ isActive }) =>
              `flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm transition-all duration-150 ${
                isActive
                  ? 'bg-[#25D366]/15 text-[#25D366] font-semibold'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              } ${collapsed ? 'justify-center' : ''}`
            }
          >
            <Icon size={16} className="flex-shrink-0" />
            {!collapsed && <span className="truncate">{label}</span>}
          </NavLink>
        ))}
        {!collapsed && (
          <p className="text-[10px] text-slate-700 text-center pt-2">v1.0.0</p>
        )}
      </div>
    </aside>
  )
}
