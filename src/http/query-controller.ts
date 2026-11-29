import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import { QueryFailure, type QueryFailureCode } from '../agent/query-failure.js'
import type { AgentQueryService } from '../agent/query-service.js'
import { sendJson } from './json-response.js'
import { isAllowedServerRequest } from './request-access.js'

const input = z.strictObject({ question: z.string().trim().min(1).max(1000) })
const maxBodyBytes = 8 * 1024
const maxConcurrentQueries = 4

const failures = {
  invalid_question: [400, 'Envía una pregunta de hasta 1000 caracteres y, si indicas un período, usa dos fechas válidas en orden.'],
  forbidden: [403, 'No se autoriza el acceso a esos datos financieros.'],
  llm_unavailable: [503, 'El proveedor de IA no está disponible o configurado.'],
  query_timeout: [504, 'La consulta excedió el tiempo límite.'],
  invalid_llm_response: [502, 'El proveedor de IA devolvió una respuesta inválida.'],
  invalid_tool_call: [502, 'El proveedor solicitó una herramienta o argumentos no permitidos.'],
  iteration_limit: [502, 'El proveedor superó el límite de llamadas a herramientas.'],
  mcp_unavailable: [502, 'No se pudo obtener el resultado financiero.'],
} satisfies Record<QueryFailureCode, [number, string]>

export function createQueryController(service: AgentQueryService, allowedHosts: readonly string[]) {
  let inFlight = 0
  return async (request: IncomingMessage, response: ServerResponse) => {
    if (!isAllowedServerRequest(request, allowedHosts) || request.headers['x-account-id'] !== undefined ||
      request.headers['x-user-id'] !== undefined) {
      sendFailure(response, 'forbidden')
      return
    }
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST')
      sendError(response, 405, 'method_not_allowed', 'Método no permitido.')
      return
    }
    if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      sendError(response, 415, 'unsupported_media_type', 'Usa Content-Type application/json.')
      return
    }

    const bytes = await readBody(request)
    if (!bytes) {
      response.setHeader('Connection', 'close')
      sendError(response, 413, 'body_too_large', 'El cuerpo de la solicitud supera 8 KiB.')
      return
    }
    let payload: unknown
    try {
      payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    } catch {
      sendError(response, 400, 'invalid_json', 'El cuerpo debe ser JSON válido en UTF-8.')
      return
    }
    const parsed = input.safeParse(payload)
    if (!parsed.success) {
      sendFailure(response, 'invalid_question')
      return
    }
    if (inFlight >= maxConcurrentQueries) {
      response.setHeader('Retry-After', '1')
      sendError(response, 429, 'too_many_queries', 'Hay demasiadas consultas simultáneas.')
      return
    }

    const disconnect = new AbortController()
    const onClose = () => disconnect.abort()
    response.once('close', onClose)
    inFlight += 1
    try {
      const result = await service.query(parsed.data.question, disconnect.signal)
      if (!response.destroyed) sendJson(response, 200, result)
    } catch (error) {
      if (response.destroyed) return
      if (!(error instanceof QueryFailure)) throw error
      sendFailure(response, error.code)
    } finally {
      inFlight -= 1
      response.off('close', onClose)
    }
  }
}

async function readBody(request: IncomingMessage): Promise<Buffer | null> {
  if (Number(request.headers['content-length']) > maxBodyBytes) return null
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes: Buffer = chunk
    length += bytes.length
    if (length > maxBodyBytes) return null
    chunks.push(bytes)
  }
  return Buffer.concat(chunks, length)
}

function sendFailure(response: ServerResponse, code: QueryFailureCode) {
  const [status, message] = failures[code]
  sendError(response, status, code, message)
}

function sendError(response: ServerResponse, status: number, code: string, message: string) {
  sendJson(response, status, { error: { code, message } })
}
