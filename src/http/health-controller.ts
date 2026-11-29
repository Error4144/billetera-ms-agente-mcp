import type { IncomingMessage, ServerResponse } from 'node:http'
import { SERVICE_INFO } from '../config/settings.js'
import { sendJson } from './json-response.js'

export function handleHealth(request: IncomingMessage, response: ServerResponse) {
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET')
    sendJson(response, 405, { error: 'Método no permitido' })
    return
  }

  sendJson(response, 200, { status: 'ok', service: SERVICE_INFO.name })
}
