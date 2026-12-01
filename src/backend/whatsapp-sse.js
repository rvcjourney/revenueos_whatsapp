const { currentWorkspace } = require('./workspace')

// Shared SSE broadcast — used by both old whatsapp.js and new webhook.js
// Events only go to the user whose workspace raised them
const sseClients = new Map() // res -> workspace id

function broadcastEvent(type, data) {
  const payload = `data: ${JSON.stringify({ type, ...data })}\n\n`
  const ws = currentWorkspace()
  for (const [client, owner] of sseClients) {
    if (owner !== ws) continue
    try { client.write(payload) } catch { sseClients.delete(client) }
  }
}

function addSSEClient(res) {
  sseClients.set(res, currentWorkspace())
  return () => sseClients.delete(res)
}

module.exports = { broadcastEvent, addSSEClient }
