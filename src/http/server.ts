import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { MockFinancialDataSource } from '../adapters/mock-financial-data-source.js'
import { AgentService } from '../agent/agent-service.js'
import { AgentQueryService } from '../agent/query-service.js'
import type { AgentSettings } from '../config/settings.js'
import type { LlmSettings } from '../config/llm-settings.js'
import { MockLlmProvider } from '../llm/mock-provider.js'
import { OpenAiLlmProvider } from '../llm/openai-provider.js'
import type { LlmProvider } from '../llm/provider.js'
import { handleMcpRequest } from '../mcp/mcp-server.js'
import { handleHealth } from './health-controller.js'
import { sendJson } from './json-response.js'
import { createQueryController } from './query-controller.js'

export function createHttpServer(settings: AgentSettings, provider = createLlmProvider(settings.llm)) {
  const financialContext = settings.financialDataMode === 'mock'
    ? { accountId: settings.mockAccountId, dataSource: new MockFinancialDataSource() }
    : undefined
  const agent = new AgentService(financialContext)
  const query = new AgentQueryService(agent, provider, settings.financialDataMode === 'mock', settings.llm.timeoutMs)
  const handleQuery = createQueryController(query, settings.allowedMcpHosts)

  const route = async (request: IncomingMessage, response: ServerResponse) => {
    switch (request.url?.split('?', 1)[0]) {
      case '/health':
        handleHealth(request, response)
        break
      case '/mcp':
        await handleMcpRequest(request, response, agent, settings.allowedMcpHosts)
        break
      case '/agent/query':
        await handleQuery(request, response)
        break
      default:
        sendJson(response, 404, { error: 'Ruta no encontrada' })
    }
  }

  return createServer({ headersTimeout: 10_000, requestTimeout: 15_000, connectionsCheckingInterval: 5_000 }, (request, response) => {
    void route(request, response).catch(() => {
      if (response.destroyed) return
      console.error('[ms-agente-mcp] Error al procesar una solicitud HTTP')
      if (response.headersSent) {
        response.destroy()
      } else {
        sendJson(response, 500, { error: 'Error interno' })
      }
    })
  })
}

function createLlmProvider(settings: LlmSettings): LlmProvider | undefined {
  switch (settings.provider) {
    case 'mock': return new MockLlmProvider()
    case 'openai': return new OpenAiLlmProvider(settings)
    case 'disabled': return undefined
  }
}
