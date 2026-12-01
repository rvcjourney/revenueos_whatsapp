// <input type="datetime-local"> uses the browser's timezone with no offset
// ("2026-01-31T18:00"). The scheduler compares UTC ISO strings, so convert at the
// edges: the server (e.g. a Docker container in UTC) may not share our timezone.

export function localInputToUtcIso(value) {
  if (!value) return ''
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString()
}

export function utcIsoToLocalInput(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
