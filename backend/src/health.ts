// Lightweight liveness probe for the HTTP listener (load balancers, readiness
// gates and container health checks).

import type { IncomingMessage, ServerResponse } from 'node:http'

const startedAt = Date.now()

export function handleHealth(_request: IncomingMessage, response: ServerResponse): void {
  const body = JSON.stringify({
    status: 'ok',
    service: 'nexus-call-signaling',
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    timestamp: new Date().toISOString(),
  })
  response.writeHead(200, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  })
  response.end(body)
}
