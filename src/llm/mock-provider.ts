import { ANSWER_OPENINGS } from './instructions.js'
import type { LlmProvider, LlmReply, LlmRequest } from './provider.js'

// Proveedor determinista para desarrollo y pruebas, sin actividad de red.
export class MockLlmProvider implements LlmProvider {
  readonly source = 'simulated'

  async complete({ question, result }: LlmRequest, signal: AbortSignal): Promise<LlmReply> {
    signal.throwIfAborted()
    if (result) return { content: ANSWER_OPENINGS[1], calls: [] }

    const { terms, dates } = question
    const wantsPeriod = dates.length > 0 || terms.some((word) => ['resumen', 'periodo', 'movimientos', 'categorias', 'mes'].includes(word))
    if (terms.length && wantsPeriod && dates.length === 2) {
      return { content: null, calls: [{
        id: 'mock-summary', name: 'get_financial_summary', arguments: JSON.stringify({ startDate: dates[0], endDate: dates[1] }),
      }] }
    }
    if (terms.length && !wantsPeriod) {
      return { content: null, calls: [{ id: 'mock-balance', name: 'get_balance', arguments: '{}' }] }
    }
    return { content: null, calls: [] }
  }
}
