const assert = require('node:assert/strict')
const { test } = require('node:test')
const { AgentService } = require('../dist/agent/agent-service.js')
const { MockFinancialDataSource } = require('../dist/adapters/mock-financial-data-source.js')

test('ejecuta el diagnóstico sin una fuente de datos financieros', async () => {
  const agent = new AgentService()

  assert.deepEqual(agent.diagnose(), { status: 'ok', service: 'ms-agente-mcp' })
  await assert.rejects(agent.getBalance(), /consultas financieras están deshabilitadas/)
})

const period = { startDate: '2026-11-01', endDate: '2026-11-30' }
const mockData = new MockFinancialDataSource()

test('calcula el saldo de todos los movimientos de la cuenta', async () => {
  const agent = new AgentService({ accountId: 'demo-account', dataSource: mockData })

  assert.deepEqual(await agent.getBalance(), {
    currency: 'CLP', source: 'simulated', totalIncomeClp: 20000, totalExpensesClp: 10000, availableBalanceClp: 10000,
  })
  await assert.rejects(mockData.listMovements('otra-cuenta'), /Cuenta ficticia desconocida/)
})

test('agrupa gastos y cuenta movimientos con fechas inicial y final inclusivas', async () => {
  const agent = new AgentService({ accountId: 'demo-account', dataSource: mockData })

  assert.deepEqual(await agent.getFinancialSummary(period), {
    ...period,
    currency: 'CLP', source: 'simulated', totalIncomeClp: 20000, totalExpensesClp: 8000,
    periodBalanceClp: 12000, movementCount: 4,
    expensesByCategory: [{ category: 'alimentacion', amountClp: 6500 }, { category: 'transporte', amountClp: 1500 }],
  })

  const lastDay = await agent.getFinancialSummary({ startDate: period.endDate, endDate: period.endDate })
  assert.equal(lastDay.periodBalanceClp, -2500)
  assert.equal(lastDay.movementCount, 1)
})

test('una cuenta sin movimientos o un período sin actividad devuelve totales cero', async () => {
  const emptyAccount = new AgentService({ accountId: 'demo-empty', dataSource: mockData })
  const activeAccount = new AgentService({ accountId: 'demo-account', dataSource: mockData })
  const inactivePeriod = { startDate: '2026-01-01', endDate: '2026-01-31' }
  const zeroTotals = { currency: 'CLP', source: 'simulated', totalIncomeClp: 0, totalExpensesClp: 0 }
  const zeroSummary = { ...zeroTotals, periodBalanceClp: 0, movementCount: 0, expensesByCategory: [] }

  assert.deepEqual(await emptyAccount.getBalance(), { ...zeroTotals, availableBalanceClp: 0 })
  assert.deepEqual(await emptyAccount.getFinancialSummary(period), { ...period, ...zeroSummary })
  assert.deepEqual(await activeAccount.getFinancialSummary(inactivePeriod), { ...inactivePeriod, ...zeroSummary })
})

test('conserva el saldo negativo y aísla los movimientos de cada cuenta', async () => {
  const negativeAccount = new AgentService({ accountId: 'demo-negative', dataSource: mockData })
  const demoAccount = new AgentService({ accountId: 'demo-account', dataSource: mockData })

  assert.deepEqual(await negativeAccount.getBalance(), {
    currency: 'CLP', source: 'simulated', totalIncomeClp: 2000, totalExpensesClp: 5000, availableBalanceClp: -3000,
  })
  assert.deepEqual((await negativeAccount.getFinancialSummary(period)).expensesByCategory, [
    { category: 'servicios', amountClp: 5000 },
  ])
  assert.equal((await demoAccount.getFinancialSummary(period)).periodBalanceClp, 12000)
})

test('rechaza montos fraccionarios y totales fuera del rango seguro de enteros', async () => {
  const balanceFor = (...amounts) => new AgentService({
    accountId: 'demo-account',
    dataSource: {
      origin: 'simulated',
      listMovements: async () => amounts.map((amountClp) => ({ date: '2026-11-01', type: 'income', amountClp })),
    },
  }).getBalance()

  await assert.rejects(balanceFor(1.5), /Monto de movimiento inválido/)
  await assert.rejects(balanceFor(Number.MAX_SAFE_INTEGER, 1), /fuera del rango/)
})

test('bloquea un proveedor real antes de consultar movimientos', async (t) => {
  const listMovements = t.mock.fn(async () => [])
  const agent = new AgentService({ accountId: 'demo-account', dataSource: { origin: 'real', listMovements } })

  await assert.rejects(agent.getBalance(), /consultas financieras están deshabilitadas/)
  await assert.rejects(agent.getFinancialSummary(period), /consultas financieras están deshabilitadas/)
  assert.equal(listMovements.mock.callCount(), 0)
})
