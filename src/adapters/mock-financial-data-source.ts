import type { FinancialBalance, FinancialDataSource } from '../agent/financial-data-source.js'

// Datos ficticios reservados para desarrollo y pruebas.
export class MockFinancialDataSource implements FinancialDataSource {
  async getBalance(accountId: string): Promise<FinancialBalance | null> {
    return accountId === 'demo-account' ? { currency: 'CLP', amountInMinorUnits: 10000 } : null
  }
}
