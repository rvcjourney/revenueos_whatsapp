import React, { useState, useEffect, useRef } from 'react'
import { Upload, Trash2, Image, FileText, Video, RefreshCw, Copy, CheckCheck, ImageIcon } from 'lucide-react'
import { api, API_URL, authHeaders, mediaUrl } from '../App'

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

function FileIcon({ type }) {
  if (type === 'image') return <Image size={28} className="text-blue-400" />
  if (type === 'video') return <Video size={28} className="text-purple-400" />
  return <FileText size={28} className="text-orange-400" />
}

export default function MediaLibrary() {
  const [files, setFiles] = useState([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [copiedPath, setCopiedPath] = useState(null)
  const inputRef = useRef(null)

  const load = async () => {
    setLoading(true)
    try { setFiles(await api('/api/media')) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  async function uploadFile(file) {
    const fd = new FormData()
    fd.append('file', file)
    const res = await fetch(`${API_URL}/api/media/upload`, { method: 'POST', body: fd, headers: authHeaders() })
    if (!res.ok) throw new Error('Upload failed')
    return res.json()
  }

  async function handleFiles(fileList) {
    setUploading(true)
    try {
      for (const file of fileList) await uploadFile(file)
      await load()
    } catch (e) { alert('Upload error: ' + e.message) }
    finally { setUploading(false) }
  }

  async function handleDelete(filename) {
    if (!confirm(`Delete "${filename}"?`)) return
    try {
      await api(`/api/media/${encodeURIComponent(filename)}`, { method: 'DELETE' })
      setFiles((p) => p.filter((f) => f.name !== filename))
    } catch (e) { alert('Delete failed: ' + e.message) }
  }

  function copyPath(path) {
    navigator.clipboard.writeText(`${API_URL || window.location.origin}${path}`).then(() => {
      setCopiedPath(path)
      setTimeout(() => setCopiedPath(null), 2000)
    })
  }

  function onDrop(e) {
    e.preventDefault()
    setDragOver(false)
    const dropped = Array.from(e.dataTransfer.files)
    if (dropped.length) handleFiles(dropped)
  }

  return (
    <div className="space-y-6 fade-in">
      <div className="page-header">
        <div>
          <h1 className="page-title">Media Library</h1>
          <p className="page-subtitle">{files.length} file{files.length !== 1 ? 's' : ''} stored locally</p>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="btn-secondary">
            <RefreshCw size={14} />Refresh
          </button>
          <button onClick={() => inputRef.current?.click()} className="btn-primary">
            <Upload size={14} />Upload File
          </button>
          <input ref={inputRef} type="file" className="hidden" accept="image/*,video/*,.pdf,.doc,.docx" multiple
            onChange={(e) => handleFiles(Array.from(e.target.files))} />
        </div>
      </div>

      {/* Drop zone */}
      <div
        onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        onClick={() => !uploading && inputRef.current?.click()}
        className={`border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-all select-none ${
          dragOver
            ? 'border-[#25D366] bg-[#25D366]/5 scale-[1.01]'
            : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50/50'
        }`}
      >
        {uploading ? (
          <div className="flex flex-col items-center gap-3">
            <div className="spinner" />
            <p className="text-sm text-slate-500 font-medium">Uploading files…</p>
          </div>
        ) : dragOver ? (
          <div className="flex flex-col items-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-[#25D366]/10 flex items-center justify-center">
              <Upload size={26} className="text-[#25D366]" />
            </div>
            <p className="text-sm font-semibold text-[#25D366]">Drop files to upload</p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center">
              <Upload size={26} className="text-slate-400" />
            </div>
            <div>
              <p className="text-sm text-slate-600 font-medium">
                Drag & drop files here or{' '}
                <span className="text-[#25D366] font-semibold">click to browse</span>
              </p>
              <p className="text-xs text-slate-400 mt-1">Images, Videos, PDFs · Max 100MB each</p>
            </div>
          </div>
        )}
      </div>

      {/* File grid */}
      {loading ? (
        <div className="flex items-center justify-center h-40"><div className="spinner" /></div>
      ) : files.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mb-4">
              <ImageIcon size={28} className="text-slate-300" />
            </div>
            <p className="text-slate-600 font-semibold mb-1">No files yet</p>
            <p className="text-slate-400 text-sm mb-5">Upload images, videos, or PDFs to use in campaigns.</p>
            <button onClick={() => inputRef.current?.click()} className="btn-primary">
              <Upload size={14} />Upload First File
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {files.map((f) => (
            <div key={f.name} className="card p-3 flex flex-col gap-2.5 group card-hover">
              {/* Preview */}
              <div className="h-28 rounded-xl bg-slate-50 flex items-center justify-center overflow-hidden relative">
                {f.mediaType === 'image' ? (
                  <img src={mediaUrl(f.path)} alt={f.name} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex flex-col items-center gap-1.5">
                    <FileIcon type={f.mediaType} />
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      {f.name.split('.').pop()}
                    </span>
                  </div>
                )}
                {/* Hover actions overlay */}
                <div className="absolute inset-0 bg-slate-900/40 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                  <button
                    onClick={(e) => { e.stopPropagation(); copyPath(f.path) }}
                    className="w-8 h-8 bg-white rounded-lg flex items-center justify-center shadow hover:bg-slate-50 transition-colors"
                    title="Copy URL"
                  >
                    {copiedPath === f.path
                      ? <CheckCheck size={13} className="text-emerald-500" />
                      : <Copy size={13} className="text-slate-600" />}
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDelete(f.name) }}
                    className="w-8 h-8 bg-white rounded-lg flex items-center justify-center shadow hover:bg-red-50 transition-colors"
                    title="Delete"
                  >
                    <Trash2 size={13} className="text-red-500" />
                  </button>
                </div>
              </div>

              <div>
                <p className="text-xs text-slate-700 font-semibold truncate leading-tight" title={f.name}>{f.name}</p>
                <p className="text-[10px] text-slate-400 mt-0.5 font-medium">{formatBytes(f.size)}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
