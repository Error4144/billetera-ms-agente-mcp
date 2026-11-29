import { SERVICE_INFO } from '../config/settings.js'
import type { FinancialDataSource, FinancialMovement, FinancialPeriod } from './financial-data-source.js'

interface FinancialContext {
  readonly accountId: string
  readonly dataSource: FinancialDataSource
}

export class FinancialQueriesDisabledError extends Error {}

export class AgentService {
  constructor(private readonly financialContext?: FinancialContext) {}

  diagnose() {
    return { status: 'ok' as const, service: SERVICE_INFO.name }
  }

  async getBalance() {
    const { currency, source, totalIncomeClp, totalExpensesClp } = await this.getFinancialTotals()
    return {
      currency,
      source,
      totalIncomeClp,
      totalExpensesClp,
      availableBalanceClp: totalIncomeClp - totalExpensesClp,
    }
  }

  async getFinancialSummary(period: FinancialPeriod) {
    const totals = await this.getFinancialTotals(period)
    return {
      startDate: period.startDate,
      endDate: period.endDate,
      ...totals,
      periodBalanceClp: totals.totalIncomeClp - totals.totalExpensesClp,
    }
  }

  private async getFinancialTotals(period?: FinancialPeriod) {
    const context = this.financialContext
    if (context?.dataSource.origin !== 'simulated') {
      throw new FinancialQueriesDisabledError('Las consultas financieras están deshabilitadas.')
    }

    const movements = await context.dataSource.listMovements(context.accountId)
    // Las fechas civiles YYYY-MM-DD tienen el mismo orden cronológico y lexicográfico.
    const inPeriod = period
      ? movements.filter(({ date }) => date >= period.startDate && date <= period.endDate)
      : movements

    return { currency: 'CLP' as const, source: context.dataSource.origin, ...sumMovements(inPeriod) }
  }
}

function sumMovements(movements: readonly FinancialMovement[]) {
  let totalIncomeClp = 0
  let totalExpensesClp = 0
  const expenses = new Map<string, number>()

  for (const movement of movements) {
    const { amountClp } = movement
    if (!Number.isSafeInteger(amountClp) || amountClp <= 0) {
      throw new RangeError('Monto de movimiento inválido')
    }

    if (movement.type === 'income') {
      totalIncomeClp += amountClp
    } else {
      totalExpensesClp += amountClp
      expenses.set(movement.category, (expenses.get(movement.category) ?? 0) + amountClp)
    }
  }

  if (!Number.isSafeInteger(totalIncomeClp) || !Number.isSafeInteger(totalExpensesClp)) {
    throw new RangeError('Totales fuera del rango de enteros seguros')
  }

  return {
    totalIncomeClp,
    totalExpensesClp,
    movementCount: movements.length,
    expensesByCategory: Array.from(expenses, ([category, amountClp]) => ({ category, amountClp }))
      .sort((left, right) => left.category.localeCompare(right.category, 'es-CL')),
  }
}
