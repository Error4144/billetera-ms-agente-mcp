import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { TLSSocket } from 'node:tls'
import { DEFAULT_MOCK_ACCOUNT_ID, isMockAccount, MockFinancialDataSource } from '../adapters/mock-financial-data-source.js'
import { AgentService } from '../agent/agent-service.js'
import { AgentQueryService } from '../agent/query-service.js'
import { verifyInternalIdentity } from '../auth/internal-jwt.js'
import type { AgentSettings } from '../config/settings.js'
import type { LlmSettings } from '../config/llm-settings.js'
import { MockLlmProvider } from '../llm/mock-provider.js'
import { OpenAiLlmProvider } from '../llm/openai-provider.js'
import type { LlmProvider } from '../llm/provider.js'
import { handleMcpRequest } from '../mcp/mcp-server.js'
import { handleHealth } from './health-controller.js'
import { sendJson } from './json-response.js'
import { createQueryController } from './query-controller.js'
import { isAllowedServerRequest, sendAccessFailure } from './request-access.js'

export function createHttpServer(settings: AgentSettings, provider = createLlmProvider(settings.llm)) {
  const synthetic = settings.financialDataMode === 'synthetic'
  const mockData = settings.financialDataMode !== 'disabled' ? new MockFinancialDataSource() : undefined
  const localMockAccount = settings.auth.mode === 'off' && settings.financialDataMode === 'mock'
    ? settings.mockAccountId
    : undefined
  const handleQuery = createQueryController(new AgentQueryService(provider, settings.llm.timeoutMs), synthetic)

  const route = async (request: IncomingMessage, response: ServerResponse) => {
    if (settings.tls && (!(request.socket instanceof TLSSocket) || !request.socket.authorized ||
      !request.socket.getPeerX509Certificate()?.subjectAltName?.split(', ').includes('URI:spiffe://billetera/bff-graphql'))) {
      sendAccessFailure(response, 403, false)
      return
    }
    const path = request.url?.split('?', 1)[0]
    switch (path) {
      case '/health':
        handleHealth(request, response)
        break
      case '/mcp':
      case '/agent/query': {
        const isMcp = path === '/mcp'
        const auth = settings.auth
        if (!isAllowedServerRequest(request, settings.allowedMcpHosts)) {
          sendAccessFailure(response, 403, isMcp)
          break
        }

        let accountId = localMockAccount
        if (auth.mode === 'jwt') {
          const tokens = request.headersDistinct.authorization
          const identity = await verifyInternalIdentity(tokens?.length === 1 ? tokens[0] : undefined, auth)
          if (!identity) {
            sendAccessFailure(response, 401, isMcp)
            break
          }
          if (synthetic && (identity.subject !== 'bff-synthetic' || identity.accountId !== DEFAULT_MOCK_ACCOUNT_ID)) {
            sendAccessFailure(response, 403, isMcp)
            break
          }
          accountId = identity.accountId
        }

        const untrustedIdentity = request.headers['x-account-id'] !== undefined || request.headers['x-user-id'] !== undefined
        if ((untrustedIdentity && (!isMcp || auth.mode === 'jwt')) || (mockData && accountId && !isMockAccount(accountId))) {
          sendAccessFailure(response, 403, isMcp)
          break
        }

        // Solo se comparte el adaptador ficticio. La cuenta y la instancia del agente pertenecen a esta solicitud.
        const agent = mockData && accountId ? new AgentService(Object.freeze({ accountId, dataSource: mockData })) : undefined
        if (isMcp) await handleMcpRequest(request, response, agent ?? new AgentService())
        else await handleQuery(request, response, agent)
        break
      }
      default:
        sendJson(response, 404, { error: 'Ruta no encontrada' })
    }
  }

  const transport = { headersTimeout: 10_000, requestTimeout: 15_000, connectionsCheckingInterval: 5_000 }
  function handle(request: IncomingMessage, response: ServerResponse) {
    void route(request, response).catch(() => {
      if (response.destroyed) return
      console.error('[ms-agente-mcp] Error al procesar una solicitud HTTP')
      if (response.headersSent) {
        response.destroy()
      } else {
        sendJson(response, 500, { error: 'Error interno' })
      }
    })
  }
  return settings.tls
    ? createHttpsServer({ ...transport, ...settings.tls, minVersion: 'TLSv1.3', requestCert: true, rejectUnauthorized: true }, handle)
    : createServer(transport, handle)
}

function createLlmProvider(settings: LlmSettings): LlmProvider | undefined {
  switch (settings.provider) {
    case 'mock': return new MockLlmProvider()
    case 'openai': return new OpenAiLlmProvider(settings)
    case 'disabled': return undefined
  }
}
