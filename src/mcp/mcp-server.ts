import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { AgentService } from '../agent/agent-service.js'
import { SERVICE_INFO } from '../config/settings.js'
import { sendJson } from '../http/json-response.js'
import { registerDiagnosticTool } from './tools/diagnostic.js'
import { registerFinancialTools } from './tools/financial.js'

export function createMcpServer(agent: AgentService) {
  const server = new McpServer(SERVICE_INFO)
  registerDiagnosticTool(server, agent)
  registerFinancialTools(server, agent)
  return server
}

export async function handleMcpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  agent: AgentService,
) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST')
    sendJson(response, 405, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Método no permitido' } })
    return
  }

  const server = createMcpServer(agent)
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 64 * 1024,
  })

  try {
    await server.connect(transport)
    response.setHeader('Cache-Control', 'no-store')
    await transport.handleRequest(request, response)
  } finally {
    await server.close()
  }
}
