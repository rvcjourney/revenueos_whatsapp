import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'

// Electron loses keyboard focus when a native dialog (alert/confirm) is dismissed,
// which breaks subsequent select dropdowns and inputs until the user clicks elsewhere.
// Patching both globals here fixes every call-site across the app without touching components.
;(function patchNativeDialogs() {
  const _alert   = window.alert.bind(window)
  const _confirm = window.confirm.bind(window)
  window.alert   = (...a) => { _alert(...a);   try { window.focus() } catch {} }
  window.confirm = (...a) => { const r = _confirm(...a); try { window.focus() } catch {}; return r }
})()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
