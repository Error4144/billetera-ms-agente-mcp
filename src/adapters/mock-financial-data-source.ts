import type { FinancialDataSource, FinancialMovement } from '../agent/financial-data-source.js'

export const DEFAULT_MOCK_ACCOUNT_ID = 'demo-account'

const fixtures = new Map<string, readonly FinancialMovement[]>([
  [DEFAULT_MOCK_ACCOUNT_ID, [
    { date: '2026-10-31', type: 'expense', category: 'transporte', amountClp: 1000 },
    { date: '2026-11-01', type: 'income', amountClp: 20000 },
    { date: '2026-11-02', type: 'expense', category: 'alimentacion', amountClp: 4000 },
    { date: '2026-11-22', type: 'expense', category: 'transporte', amountClp: 1500 },
    { date: '2026-11-30', type: 'expense', category: 'alimentacion', amountClp: 2500 },
    { date: '2026-12-01', type: 'expense', category: 'servicios', amountClp: 1000 },
  ]],
  ['demo-empty', []],
  ['demo-negative', [
    { date: '2026-11-10', type: 'income', amountClp: 2000 },
    { date: '2026-11-11', type: 'expense', category: 'servicios', amountClp: 5000 },
  ]],
])

export function isMockAccount(accountId: string): boolean {
  return fixtures.has(accountId)
}

// Datos ficticios reservados para desarrollo y pruebas.
export class MockFinancialDataSource implements FinancialDataSource {
  readonly origin = 'simulated'

  async listMovements(accountId: string): Promise<readonly FinancialMovement[]> {
    const movements = fixtures.get(accountId)
    if (!movements) throw new Error('Cuenta ficticia desconocida')
    return movements.map((movement) => ({ ...movement }))
  }
}
