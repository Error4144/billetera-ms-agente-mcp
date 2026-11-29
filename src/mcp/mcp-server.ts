import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { AgentService } from '../agent/agent-service.js'
import { SERVICE_INFO } from '../config/settings.js'
import { sendJson } from '../http/json-response.js'
import { registerDiagnosticTool } from './tools/diagnostic.js'
import { registerFinancialTools } from './tools/financial.js'

export async function handleMcpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  agent: AgentService,
  allowedHosts: readonly string[],
) {
  const hostname = request.headers.host?.toLowerCase().replace(/:\d{1,5}$/, '')
  // El endpoint está destinado a clientes MCP que se conectan desde un servidor.
  if (!hostname || !allowedHosts.includes(hostname) || request.headers.origin !== undefined) {
    sendJson(response, 403, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Acceso denegado' } })
    return
  }

  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST')
    sendJson(response, 405, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Método no permitido' } })
    return
  }

  const server = new McpServer(SERVICE_INFO)
  registerDiagnosticTool(server, agent)
  registerFinancialTools(server, agent)
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 64 * 1024,
  })

  try {
    await server.connect(transport)
    await transport.handleRequest(request, response)
  } finally {
    await server.close()
  }
}
