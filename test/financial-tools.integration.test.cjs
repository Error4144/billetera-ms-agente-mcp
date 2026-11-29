const assert = require('node:assert/strict')
const { once } = require('node:events')
const { test } = require('node:test')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js')
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js')
const { AgentService } = require('../dist/agent/agent-service.js')
const { readAgentSettings } = require('../dist/config/settings.js')
const { createHttpServer } = require('../dist/http/server.js')
const { registerFinancialTools } = require('../dist/mcp/tools/financial.js')

const period = { startDate: '2026-11-01', endDate: '2026-11-30' }

async function connect(t, transport) {
  const client = new Client({ name: 'prueba-finanzas-mcp', version: '0.1.0' })
  t.after(() => client.close())
  await client.connect(transport)
  return client
}

async function startMockServer(t, accountId) {
  const settings = readAgentSettings({
    NODE_ENV: 'test', FINANCIAL_DATA_MODE: 'mock', FINANCIAL_MOCK_ACCOUNT_ID: accountId,
  })
  const server = createHttpServer(settings)
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())))
  server.listen(0, settings.host)
  await once(server, 'listening')
  return `http://${settings.host}:${server.address().port}`
}

test('el cliente MCP oficial descubre y ejecuta las tres herramientas', async (t) => {
  const baseUrl = process.env.MCP_FINANCIAL_TEST_URL ?? await startMockServer(t, 'demo-account')
  const client = await connect(t, new StreamableHTTPClientTransport(new URL('/mcp', baseUrl), {
    requestInit: { headers: { 'X-Account-Id': 'demo-negative' } },
  }))

  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(({ name }) => name).sort(), ['diagnostico', 'get_balance', 'get_financial_summary'])
  assert.ok(tools.every(({ annotations }) => annotations?.readOnlyHint))
  assert.ok(tools.every(({ inputSchema }) => inputSchema.additionalProperties === false))

  const expectedResults = [
    [{ name: 'diagnostico' }, { status: 'ok', service: 'ms-agente-mcp' }],
    [{ name: 'get_balance' }, {
      currency: 'CLP', source: 'simulated', totalIncomeClp: 20000, totalExpensesClp: 10000, availableBalanceClp: 10000,
    }],
    [{ name: 'get_financial_summary', arguments: period }, {
      ...period,
      currency: 'CLP', source: 'simulated', totalIncomeClp: 20000, totalExpensesClp: 8000,
      periodBalanceClp: 12000, movementCount: 4,
      expensesByCategory: [{ category: 'alimentacion', amountClp: 6500 }, { category: 'transporte', amountClp: 1500 }],
    }],
  ]

  for (const [call, expected] of expectedResults) {
    const result = await client.callTool(call)
    assert.equal(result.isError, undefined)
    assert.deepEqual(result.structuredContent, expected)
    assert.deepEqual(JSON.parse(result.content[0].text), expected)
    t.diagnostic(`${call.name} ${JSON.stringify(result.structuredContent)}`)
  }
})

test('MCP rechaza fechas inválidas, períodos invertidos e identificadores enviados por el cliente', async (t) => {
  const baseUrl = process.env.MCP_FINANCIAL_TEST_URL ?? await startMockServer(t, 'demo-account')
  const client = await connect(t, new StreamableHTTPClientTransport(new URL('/mcp', baseUrl)))

  for (const args of [
    { ...period, startDate: '2026-02-29' },
    { ...period, endDate: '2026-11-31' },
    { ...period, startDate: '2026-11-01T00:00:00Z' },
    { startDate: period.endDate, endDate: period.startDate },
    { ...period, accountId: 'demo-negative' },
  ]) {
    const invalid = await client.callTool({ name: 'get_financial_summary', arguments: args })
    assert.equal(invalid.isError, true)
    assert.equal(invalid.structuredContent, undefined)
    assert.match(invalid.content[0].text, /Input validation error/)
  }

  const invalidBalance = await client.callTool({ name: 'get_balance', arguments: { accountId: 'demo-negative' } })
  assert.equal(invalidBalance.isError, true)
  assert.match(invalidBalance.content[0].text, /Input validation error/)
})

test('la configuración HTTP fija la cuenta ficticia aunque el cliente envíe otra en una cabecera', async (t) => {
  const baseUrl = await startMockServer(t, 'demo-negative')
  const client = await connect(t, new StreamableHTTPClientTransport(new URL('/mcp', baseUrl), {
    requestInit: { headers: { 'X-Account-Id': 'demo-account' } },
  }))

  const result = await client.callTool({ name: 'get_balance' })
  assert.deepEqual(result.structuredContent, {
    currency: 'CLP', source: 'simulated', totalIncomeClp: 2000, totalExpensesClp: 5000, availableBalanceClp: -3000,
  })
})

test('un fallo del proveedor devuelve un error MCP sin filtrar sus detalles', async (t) => {
  const log = t.mock.method(console, 'error', () => {})
  const agent = new AgentService({
    accountId: 'demo-account',
    dataSource: {
      origin: 'simulated',
      async listMovements() { throw new Error('detalle interno del proveedor') },
    },
  })
  const server = new McpServer({ name: 'prueba-proveedor', version: '0.1.0' })
  registerFinancialTools(server, agent)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  t.after(() => server.close())
  await server.connect(serverTransport)
  const client = await connect(t, clientTransport)

  for (const call of [{ name: 'get_balance' }, { name: 'get_financial_summary', arguments: period }]) {
    const result = await client.callTool(call)
    assert.equal(result.isError, true)
    assert.equal(result.structuredContent, undefined)
    assert.deepEqual(result.content, [{ type: 'text', text: 'No fue posible consultar los datos financieros.' }])
  }
  assert.deepEqual(log.mock.calls.map(({ arguments: args }) => args), [
    ['[ms-agente-mcp] Error al consultar los datos financieros'],
    ['[ms-agente-mcp] Error al consultar los datos financieros'],
  ])
})
