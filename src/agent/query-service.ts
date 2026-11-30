import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ANSWER_OPENINGS } from '../llm/instructions.js'
import { InvalidLlmResponseError, LlmQuotaError, LlmRefusalError, type LlmProvider, type LlmReply, type LlmRequest, type LlmToolCall } from '../llm/provider.js'
import { createMcpServer } from '../mcp/mcp-server.js'
import { financialToolSchemas, isFinancialTool } from '../mcp/tools/financial.js'
import type { AgentService } from './agent-service.js'
import { QueryFailure } from './query-failure.js'
import { projectQuestion } from './query-question.js'

const formatClp = new Intl.NumberFormat('es-CL')
const noInformation = 'No dispongo de información para responder esa consulta de la billetera. Para un resumen, indica las dos fechas en formato AAAA-MM-DD.'

export class AgentQueryService {
  constructor(
    private readonly provider: LlmProvider | undefined,
    private readonly timeoutMs: number,
  ) {}

  async query(question: string, clientSignal: AbortSignal, agent: AgentService | undefined, requiredTool?: keyof typeof financialToolSchemas) {
    const projected = projectQuestion(question)
    const provider = this.provider
    if (!provider || (requiredTool && provider.name !== 'gemini')) throw new QueryFailure('llm_unavailable')
    if (!agent) throw new QueryFailure('forbidden')

    const signal = AbortSignal.any([clientSignal, AbortSignal.timeout(this.timeoutMs)])
    const server = createMcpServer(agent)
    const client = new Client({ name: 'billetera-agent-rest', version: '0.1.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const options = { signal, timeout: this.timeoutMs }
    const metadata = { currency: 'CLP' as const, llmSource: provider.source, ...(requiredTool && { provider: provider.name }) }

    try {
      await server.connect(serverTransport)
      await client.connect(clientTransport, options)
      const { tools } = await client.listTools(undefined, options)
      const offered = tools.filter(({ name }) => isFinancialTool(name) && (!requiredTool || name === requiredTool))
      if (requiredTool && !offered.length) throw new QueryFailure('mcp_unavailable')
      const request = { question: projected, tools: offered, requiredTool }

      const plan = await complete(provider, request, signal)
      if (plan.calls.length > 1) throw new QueryFailure('iteration_limit')
      if (!projected.terms.length || !plan.calls.length) {
        if (requiredTool) throw new QueryFailure('invalid_llm_response')
        return { ...metadata, answer: noInformation, source: null, toolsUsed: [] }
      }

      const call = plan.calls[0]
      const args = validateToolCall(call, request)
      const response = await client.callTool({ name: call.name, arguments: args }, undefined, options)
      if (response.isError) throw new QueryFailure('mcp_unavailable')

      const result = readFinancialResult(call.name, response.structuredContent)
      if (result.content.source !== 'simulated') throw new QueryFailure('forbidden')
      const final = await complete(provider, {
        ...request,
        result: { call: { ...call, arguments: JSON.stringify(args) }, content: result.content },
      }, signal)
      if (final.calls.length) throw new QueryFailure('iteration_limit')

      const text = final.content?.trim()
      // Conserva solo la apertura permitida aunque Gemini agregue una explicación.
      const opening = ANSWER_OPENINGS.find((phrase) => text === phrase || (
        requiredTool && text?.startsWith(phrase) && /^\s/.test(text.slice(phrase.length))
      ))
      if (requiredTool && !opening) throw new QueryFailure('invalid_llm_response')
      return { ...metadata, source: result.content.source, toolsUsed: [call.name], answer: `${opening ?? ANSWER_OPENINGS[0]} ${result.answer} Datos simulados.` }
    } catch (error) {
      if (signal.aborted) throw new QueryFailure('query_timeout')
      if (error instanceof QueryFailure) throw error
      throw new QueryFailure('mcp_unavailable')
    } finally {
      await client.close()
      await server.close()
    }
  }
}

async function complete(provider: LlmProvider, request: LlmRequest, signal: AbortSignal): Promise<LlmReply> {
  signal.throwIfAborted()
  try {
    const reply = await provider.complete(request, signal)
    signal.throwIfAborted()
    return reply
  } catch (error) {
    if (error instanceof LlmQuotaError) throw new QueryFailure('llm_quota')
    if (error instanceof LlmRefusalError) throw new QueryFailure('llm_refused')
    throw new QueryFailure(error instanceof InvalidLlmResponseError ? 'invalid_llm_response' : 'llm_unavailable')
  }
}

function validateToolCall(call: LlmToolCall, request: LlmRequest) {
  const { name, arguments: json } = call
  if (!isFinancialTool(name) || !request.tools.some((tool) => tool.name === name) ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(call.id) || json.length > 512) {
    throw new QueryFailure('invalid_tool_call')
  }

  let args: unknown
  try {
    args = JSON.parse(json)
  } catch {
    throw new QueryFailure('invalid_tool_call')
  }
  if (name === 'get_balance') {
    const parsed = financialToolSchemas.get_balance.input.safeParse(args)
    if (!parsed.success || request.question.dates.length) throw new QueryFailure('invalid_tool_call')
    return parsed.data
  }

  const parsed = financialToolSchemas.get_financial_summary.input.safeParse(args)
  const [startDate, endDate] = request.question.dates
  if (!parsed.success || parsed.data.startDate !== startDate || parsed.data.endDate !== endDate) {
    throw new QueryFailure('invalid_tool_call')
  }
  return parsed.data
}

function readFinancialResult(name: string, structuredContent: unknown) {
  if (name === 'get_balance') {
    const content = financialToolSchemas.get_balance.output.parse(structuredContent)
    const answer = `Saldo disponible: ${clp(content.availableBalanceClp)}. Ingresos: ${clp(content.totalIncomeClp)}. Gastos: ${clp(content.totalExpensesClp)}.`
    return { content, answer }
  }

  const content = financialToolSchemas.get_financial_summary.output.parse(structuredContent)
  const categories = content.expensesByCategory.map(({ category, amountClp }) => `${category} (${clp(amountClp)})`)
  const answer = [
    `Del ${content.startDate} al ${content.endDate}, el balance fue de ${clp(content.periodBalanceClp)}.`,
    `Ingresos: ${clp(content.totalIncomeClp)}. Gastos: ${clp(content.totalExpensesClp)}.`,
    `Movimientos: ${formatClp.format(content.movementCount)}.`,
    categories.length ? `Gastos por categoría: ${categories.join(', ')}.` : 'Sin gastos por categoría.',
  ].join(' ')
  return { content, answer }
}

function clp(amount: number) {
  return `${formatClp.format(amount)} CLP`
}
