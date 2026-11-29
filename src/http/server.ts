import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { MockFinancialDataSource } from '../adapters/mock-financial-data-source.js'
import { AgentService } from '../agent/agent-service.js'
import type { AgentSettings } from '../config/settings.js'
import { handleMcpRequest } from '../mcp/mcp-server.js'
import { handleHealth } from './health-controller.js'
import { sendJson } from './json-response.js'

export function createHttpServer(settings: AgentSettings) {
  const financialContext = settings.financialDataMode === 'mock'
    ? { accountId: settings.mockAccountId, dataSource: new MockFinancialDataSource() }
    : undefined
  const agent = new AgentService(financialContext)

  const route = async (request: IncomingMessage, response: ServerResponse) => {
    switch (request.url?.split('?', 1)[0]) {
      case '/health':
        handleHealth(request, response)
        break
      case '/mcp':
        await handleMcpRequest(request, response, agent, settings.allowedMcpHosts)
        break
      default:
        sendJson(response, 404, { error: 'Ruta no encontrada' })
    }
  }

  return createServer({ headersTimeout: 10_000, requestTimeout: 15_000, connectionsCheckingInterval: 5_000 }, (request, response) => {
    void route(request, response).catch(() => {
      console.error('[ms-agente-mcp] Error al procesar una solicitud HTTP')
      if (response.headersSent) {
        response.destroy()
      } else {
        sendJson(response, 500, { error: 'Error interno' })
      }
    })
  })
}
