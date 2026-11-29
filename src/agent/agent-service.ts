import { SERVICE_INFO } from '../config/settings.js'
import type { FinancialBalance, FinancialDataSource } from './financial-data-source.js'

export class AgentService {
  constructor(private readonly financialDataSource?: FinancialDataSource) {}

  diagnose() {
    return { status: 'ok' as const, service: SERVICE_INFO.name }
  }

  async getBalance(accountId: string): Promise<FinancialBalance | null> {
    if (!this.financialDataSource) {
      throw new Error('La consulta financiera está deshabilitada')
    }
    return this.financialDataSource.getBalance(accountId)
  }
}
