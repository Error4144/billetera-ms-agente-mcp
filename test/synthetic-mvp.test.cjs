const assert = require('node:assert/strict')
const { test } = require('node:test')
const { setTimeout: wait } = require('node:timers/promises')

const agent = async () => {
  const { AgentQueryService } = await import('../dist/agent/query-service.js')
  const { AgentService } = await import('../dist/agent/agent-service.js')
  const { MockFinancialDataSource } = await import('../dist/adapters/mock-financial-data-source.js')
  const { OpenAiLlmProvider } = await import('../dist/llm/openai-provider.js')
  const fixture = new AgentService({ accountId: 'demo-account', dataSource: new MockFinancialDataSource() })
  const provider = fetch => new OpenAiLlmProvider({
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.1-flash-lite', apiKey: 'test-only-key',
  }, fetch)
  return { AgentQueryService, fixture, provider }
}

test('the Gemini wire payload contains only fixed projection and validated synthetic MCP aggregates', async () => {
  const { AgentQueryService, fixture, provider } = await agent()
  const cases = [
    {
      question: 'Consulta el saldo disponible.', tool: 'get_balance', args: {},
      input: { terms: ['saldo', 'disponible'], dates: [] },
      output: { currency: 'CLP', source: 'simulated', availableBalanceClp: 10000, totalIncomeClp: 20000, totalExpensesClp: 10000 },
      opening: 'Este es el resultado de tu consulta.',
    },
    {
      question: 'Resume ingresos y gastos del 2026-11-01 al 2026-11-30.', tool: 'get_financial_summary',
      args: { startDate: '2026-11-01', endDate: '2026-11-30' },
      input: { terms: ['ingresos', 'gastos'], dates: ['2026-11-01', '2026-11-30'] },
      output: { currency: 'CLP', source: 'simulated', startDate: '2026-11-01', endDate: '2026-11-30',
        totalIncomeClp: 20000, totalExpensesClp: 8000, periodBalanceClp: 12000, movementCount: 4,
        expensesByCategory: [{ category: 'alimentacion', amountClp: 6500 }, { category: 'transporte', amountClp: 1500 }] },
      opening: 'Aquí tienes los datos de tu billetera.',
      extraText: '\n\nEste resumen contiene una cifra inventada de 99.999 CLP.',
    },
  ]
  for (const example of cases) {
    const messages = []
    const service = new AgentQueryService(provider(async (url, options) => {
      assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions')
      assert.deepEqual(options.headers, { Authorization: 'Bearer test-only-key', 'Content-Type': 'application/json' })
      const request = JSON.parse(options.body)
      messages.push(request)
      const message = messages.length === 1 ? { content: null, tool_calls: [{
        id: 'tool-run', type: 'function', function: { name: example.tool, arguments: JSON.stringify(example.args) },
      }] } : { content: example.opening + (example.extraText ?? '') }
      return Response.json({ choices: [{ message }] })
    }), 2000)
    const reply = await service.query(example.question, new AbortController().signal, fixture, example.tool)
    assert.deepEqual([reply.provider, reply.llmSource, reply.source, reply.toolsUsed], ['gemini', 'real', 'simulated', [example.tool]])
    assert.equal(messages.length, 2)
    for (const request of messages) {
      assert.equal(request.reasoning_effort, 'minimal')
      assert.deepEqual(request.tools.map(item => item.function.name), [example.tool])
      assert.deepEqual(JSON.parse(request.messages[1].content), example.input)
      assert.doesNotMatch(JSON.stringify(request), /demo-account|bff-synthetic|usuarioId|account_id|@example/)
    }
    assert.deepEqual(messages[0].tool_choice, { type: 'function', function: { name: example.tool } })
    assert.deepEqual(JSON.parse(messages[1].messages.find(item => item.role === 'tool').content), example.output)
    assert.ok(reply.answer.startsWith(`${example.opening} `))
    assert.doesNotMatch(reply.answer, /99\.999/)
    assert.match(reply.answer, /Datos simulados\.$/)
  }
})

test('quota, refusal, timeout and unavailability never return a fabricated Gemini result', async () => {
  const { AgentQueryService, fixture, provider } = await agent()
  const cases = [
    ['llm_quota', async () => new Response(null, { status: 429 })],
    ['llm_refused', async () => Response.json({ choices: [{ message: { refusal: 'blocked' } }] })],
    ['llm_unavailable', async () => new Response(null, { status: 503 })],
    ['query_timeout', async (_url, options) => wait(2000, undefined, { signal: options.signal })],
  ]
  for (const [code, fetch] of cases) {
    const service = new AgentQueryService(provider(fetch), 500)
    await assert.rejects(service.query('Consulta el saldo disponible.', new AbortController().signal, fixture, 'get_balance'), { code })
  }
})
