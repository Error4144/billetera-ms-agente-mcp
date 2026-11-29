import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { AgentService } from '../../agent/agent-service.js'
import { SERVICE_INFO } from '../../config/settings.js'

export function registerDiagnosticTool(server: McpServer, agent: AgentService) {
  server.registerTool('diagnostico', {
    description: 'Verifica que el agente puede ejecutar herramientas MCP.',
    inputSchema: z.strictObject({}),
    outputSchema: { status: z.literal('ok'), service: z.literal(SERVICE_INFO.name) },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, () => {
    const result = agent.diagnose()
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      structuredContent: result,
    }
  })
}
