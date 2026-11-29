import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { FinancialQueriesDisabledError, type AgentService } from '../../agent/agent-service.js'

const totalFields = {
  currency: z.literal('CLP'),
  source: z.enum(['simulated', 'real']),
  totalIncomeClp: z.int().nonnegative(),
  totalExpensesClp: z.int().nonnegative(),
}

const periodFields = { startDate: z.iso.date(), endDate: z.iso.date() }
const periodInput = z.strictObject(periodFields).refine(({ startDate, endDate }) => startDate <= endDate, {
  message: 'endDate debe ser igual o posterior a startDate',
  path: ['endDate'],
})
const annotations = { readOnlyHint: true, openWorldHint: false }

export const financialToolSchemas = {
  get_balance: {
    input: z.strictObject({}),
    output: z.strictObject({ ...totalFields, availableBalanceClp: z.int() }),
  },
  get_financial_summary: {
    input: periodInput,
    output: z.strictObject({
      ...periodFields,
      ...totalFields,
      periodBalanceClp: z.int(),
      movementCount: z.int().nonnegative(),
      expensesByCategory: z.array(z.object({ category: z.string(), amountClp: z.int().positive() })),
    }),
  },
}

export function isFinancialTool(name: string): name is keyof typeof financialToolSchemas {
  return name === 'get_balance' || name === 'get_financial_summary'
}

export function registerFinancialTools(server: McpServer, agent: AgentService) {
  const balance = financialToolSchemas.get_balance
  const summary = financialToolSchemas.get_financial_summary
  server.registerTool('get_balance', {
    description: 'Consulta el saldo en pesos chilenos de la cuenta vinculada por el servidor.',
    inputSchema: balance.input,
    outputSchema: balance.output,
    annotations,
  }, () => financialResult(() => agent.getBalance()))

  server.registerTool('get_financial_summary', {
    description: 'Resume los movimientos de la cuenta vinculada por el servidor. Usa fechas YYYY-MM-DD de Chile (America/Santiago), con ambos días incluidos.',
    inputSchema: summary.input,
    outputSchema: summary.output,
    annotations,
  }, (period) => financialResult(() => agent.getFinancialSummary(period)))
}

async function financialResult(query: () => Promise<Record<string, unknown>>): Promise<CallToolResult> {
  try {
    const result = await query()
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      structuredContent: result,
    }
  } catch (error) {
    const disabled = error instanceof FinancialQueriesDisabledError
    if (!disabled) console.error('[ms-agente-mcp] Error al consultar los datos financieros')
    const message = disabled
      ? 'Las consultas financieras están deshabilitadas.'
      : 'No fue posible consultar los datos financieros.'
    return {
      isError: true,
      content: [{ type: 'text', text: message }],
    }
  }
}
