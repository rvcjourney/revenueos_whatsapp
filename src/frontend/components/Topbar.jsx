import React, { useState, useRef, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Bell, X, ChevronRight, Send, LogOut, CheckCircle, Megaphone, UserCircle2, Wifi, WifiOff } from 'lucide-react'
import { api } from '../App'
import { META_API } from '../features'

const TITLES = {
  '/':                  { label: 'Dashboard' },
  '/devices':           { label: 'Devices' },
  '/send':              { label: 'Send Message' },
  '/contacts':          { label: 'Contacts' },
  '/templates':         { label: 'Templates' },
  '/campaigns':         { label: 'Campaigns' },
  '/autoreply':         { label: 'Auto Reply' },
  '/welcome':           { label: 'Welcome Message' },
  '/scheduler':         { label: 'Scheduler' },
  '/filter':            { label: 'Number Filter' },
  '/unsubscribers':     { label: 'Unsubscribers' },
  '/media':             { label: 'Media Library' },
  '/reports':           { label: 'Reports' },
  '/received':          { label: 'Received Messages' },
  '/settings':          { label: 'Settings' },
  '/clients':           { label: 'Clients' },
  '/api-setup':         { label: 'API Setup' },
  '/template-manager':  { label: 'Template Manager' },
  '/analytics':         { label: 'Analytics' },
}

export default function Topbar({ notifications = [], sseStatus, onLogout, currentUser }) {
  const [open, setOpen]               = useState(false)
  const [seenCount, setSeenCount]     = useState(0)
  const [apiOk, setApiOk]             = useState(null)
  const [confirmLogout, setConfirmLogout] = useState(false)

  const unread = Math.max(0, notifications.length - seenCount)
  const ref = useRef(null)
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    if (!META_API) return
    api('/api/meta/credentials').then((d) => setApiOk(!!d.phone_number_id)).catch(() => setApiOk(false))
  }, [])

  useEffect(() => {
    function handle(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handle)
    return () => document.removeEventListener('mousedown', handle)
  }, [])


  const pageInfo = TITLES[location.pathname] || { label: 'WAMarketer Pro' }

  return (
    <div className="h-[60px] bg-white border-b border-slate-100 flex items-center justify-between px-6 flex-shrink-0 shadow-sm">
      {/* Left: Page title */}
      <div className="flex items-center gap-1.5 text-sm">
        <span className="text-slate-400 text-xs">WAMarketer Pro</span>
        <ChevronRight size={12} className="text-slate-300" />
        <span className="font-semibold text-slate-800">{pageInfo.label}</span>
      </div>

      {/* Right: Actions */}
      <div className="flex items-center gap-2">
        {/* Meta API status dot */}
        {META_API && apiOk !== null && (
          <button
            onClick={() => navigate('/api-setup')}
            title={apiOk ? 'Meta API connected' : 'Meta API not configured — click to set up'}
            className={`flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-full border transition-colors ${
              apiOk
                ? 'bg-emerald-50 text-emerald-700 border-emerald-100 hover:bg-emerald-100'
                : 'bg-amber-50 text-amber-700 border-amber-100 hover:bg-amber-100'
            }`}
          >
            {apiOk
              ? <Wifi size={12} />
              : <WifiOff size={12} />}
            <span className="hidden sm:inline">{apiOk ? 'API' : 'Setup API'}</span>
          </button>
        )}

        {/* Live indicator */}
        <div className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full ${
          sseStatus === 'connected'
            ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
            : 'bg-red-50 text-red-600 border border-red-100'
        }`}>
          <span className={`w-1.5 h-1.5 rounded-full ${sseStatus === 'connected' ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}`} />
          {sseStatus === 'connected' ? 'Live' : 'Offline'}
        </div>

        {/* Quick send */}
        <button
          onClick={() => navigate('/send')}
          className="btn-primary text-xs px-3 py-1.5"
        >
          <Send size={12} />
          Bulk Send
        </button>

        {/* User badge */}
        {currentUser && (
          <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl">
            <UserCircle2 size={15} className="text-slate-400" />
            <span className="text-xs font-semibold text-slate-700">{currentUser.name}</span>
            {currentUser.role !== 'user' && (
              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                currentUser.role === 'admin'
                  ? 'bg-purple-100 text-purple-700'
                  : 'bg-slate-200 text-slate-600'
              }`}>
                {currentUser.role}
              </span>
            )}
          </div>
        )}

        {/* Logout */}
        {onLogout && (
          confirmLogout ? (
            <div className="flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-xl px-2 py-1">
              <span className="text-xs text-red-700 font-semibold">Sign out?</span>
              <button
                onClick={() => { setConfirmLogout(false); onLogout() }}
                className="text-xs bg-red-500 text-white px-2 py-0.5 rounded-lg font-semibold hover:bg-red-600 transition-colors"
              >Yes</button>
              <button
                onClick={() => setConfirmLogout(false)}
                className="text-xs text-slate-500 hover:text-slate-700 px-1"
              >No</button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmLogout(true)}
              className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-slate-100 transition-colors text-slate-500 hover:text-red-500"
              title="Sign out"
            >
              <LogOut size={16} />
            </button>
          )
        )}

        {/* Notifications */}
        <div className="relative" ref={ref}>
          <button
            onClick={() => { setOpen((o) => !o); setSeenCount(notifications.length) }}
            className="relative w-9 h-9 flex items-center justify-center rounded-xl hover:bg-slate-100 transition-colors text-slate-500 hover:text-slate-700"
          >
            <Bell size={17} />
            {unread > 0 && (
              <span className="absolute top-1.5 right-1.5 w-4 h-4 bg-red-500 rounded-full text-[9px] text-white font-bold flex items-center justify-center">
                {unread > 9 ? '9+' : unread}
              </span>
            )}
          </button>

          {open && (
            <div className="absolute right-0 top-12 w-80 bg-white rounded-2xl shadow-xl border border-slate-100 z-50 fade-in overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
                <span className="font-bold text-sm text-slate-800">Notifications</span>
                <button onClick={() => setOpen(false)} className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100">
                  <X size={14} />
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto">
                {notifications.length === 0 ? (
                  <div className="py-10 text-center">
                    <Bell size={28} className="text-slate-200 mx-auto mb-2" />
                    <p className="text-sm text-slate-400">No notifications yet</p>
                    <p className="text-xs text-slate-300 mt-1">Notifications appear after sending messages</p>
                  </div>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      className="px-4 py-3 hover:bg-slate-50 cursor-pointer border-b border-slate-50 last:border-0"
                      onClick={() => { navigate(n.route || '/'); setOpen(false) }}
                    >
                      <div className="flex items-start gap-2.5">
                        <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${
                          n.kind === 'campaign' ? 'bg-purple-50' : 'bg-emerald-50'
                        }`}>
                          {n.kind === 'campaign'
                            ? <Megaphone size={13} className="text-purple-500" />
                            : <CheckCircle size={13} className="text-emerald-500" />
                          }
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-slate-800 font-semibold leading-tight">{n.text}</p>
                          {n.sub && <p className="text-xs text-slate-500 mt-0.5 truncate">{n.sub}</p>}
                          <p className="text-[10px] text-slate-400 mt-1">{n.time}</p>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
