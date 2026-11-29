const assert = require('node:assert/strict')
const { test } = require('node:test')
const { AgentService } = require('../dist/agent/agent-service.js')
const { MockFinancialDataSource } = require('../dist/adapters/mock-financial-data-source.js')

test('ejecuta el diagnóstico sin una fuente de datos financieros', async () => {
  const agent = new AgentService()

  assert.deepEqual(agent.diagnose(), { status: 'ok', service: 'ms-agente-mcp' })
  await assert.rejects(agent.getBalance('demo-account'), /consulta financiera está deshabilitada/)
})

test('el adaptador simulado devuelve únicamente el saldo de la cuenta ficticia', async () => {
  const agent = new AgentService(new MockFinancialDataSource())

  assert.deepEqual(await agent.getBalance('demo-account'), { currency: 'CLP', amountInMinorUnits: 10000 })
  assert.equal(await agent.getBalance('otra-cuenta'), null)
})
