export interface FinancialBalance {
  currency: string
  amountInMinorUnits: number
}

export interface FinancialDataSource {
  getBalance(accountId: string): Promise<FinancialBalance | null>
}
