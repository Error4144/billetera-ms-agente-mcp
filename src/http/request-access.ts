import type { IncomingMessage } from 'node:http'

export function isAllowedServerRequest(request: IncomingMessage, allowedHosts: readonly string[]): boolean {
  const hostname = request.headers.host?.toLowerCase().replace(/:\d{1,5}$/, '')
  // Los clientes de ambas interfaces se conectan desde un servidor.
  return hostname !== undefined && allowedHosts.includes(hostname) && request.headers.origin === undefined
}
