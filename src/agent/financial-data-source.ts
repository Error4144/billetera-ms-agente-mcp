export interface FinancialPeriod {
  startDate: string
  endDate: string
}

export type FinancialMovement = { date: string; amountClp: number } & (
  | { type: 'income' }
  | { type: 'expense'; category: string }
)

export interface FinancialDataSource {
  readonly origin: 'simulated' | 'real'
  listMovements(accountId: string): Promise<readonly FinancialMovement[]>
}
