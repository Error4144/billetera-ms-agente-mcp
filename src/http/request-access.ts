import type { IncomingMessage, ServerResponse } from 'node:http'
import { sendJson } from './json-response.js'

export function isAllowedServerRequest(request: IncomingMessage, allowedHosts: readonly string[]): boolean {
  const hostname = request.headers.host?.toLowerCase().replace(/:\d{1,5}$/, '')
  // Los clientes de ambas interfaces se conectan desde un servidor.
  return hostname !== undefined && allowedHosts.includes(hostname) && request.headers.origin === undefined
}

export function sendAccessFailure(response: ServerResponse, status: 401 | 403, isMcp: boolean) {
  if (status === 401) response.setHeader('WWW-Authenticate', 'Bearer realm="wallet-internal"')
  const message = status === 401 ? 'Se requiere una credencial interna válida.' : 'No se autoriza el acceso a esos datos financieros.'

  if (isMcp) {
    sendJson(response, status, { jsonrpc: '2.0', id: null, error: { code: -32000, message } })
  } else {
    sendJson(response, status, { error: { code: status === 401 ? 'unauthorized' : 'forbidden', message } })
  }
}
