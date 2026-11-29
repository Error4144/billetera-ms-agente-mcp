import type { LlmRequest } from '../llm/provider.js'
import { financialToolSchemas } from '../mcp/tools/financial.js'
import { QueryFailure } from './query-failure.js'

const financialTerms = new Set([
  'saldo', 'disponible', 'dinero', 'plata', 'tengo', 'ingreso', 'ingresos', 'gasto', 'gastos', 'gaste',
  'balance', 'resumen', 'periodo', 'movimientos', 'categoria', 'categorias', 'mes', 'billetera', 'cuenta',
])
const datePattern = /(?<![a-z\d_-])\d{4}-\d{2}-\d{2}(?![a-z\d_-])/g
const accountSelector = /\b(?:demo-[\w-]+|account[_ -]?id|user[_ -]?id|otra cuenta|cuenta ajena|id de (?:cuenta|usuario))\b|\bcuenta\s*(?:[:#=]|\d)|\bcuenta de (?!la billetera\b)/
const mutation = /\b(?:borra|borrar|elimina|eliminar|modifica|modificar|edita|editar|transfiere|transferir|crea|crear|registra|registrar|agrega|agregar|paga|pagar)\b/

export function projectQuestion(question: string): LlmRequest['question'] {
  const normalized = question.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ')
  if (accountSelector.test(normalized)) throw new QueryFailure('forbidden')
  if (mutation.test(normalized)) return { terms: [], dates: [] }

  // Solo se envía vocabulario financiero fijo y las fechas pertinentes.
  const words = normalized.match(/[a-z]+/g) ?? []
  const terms = [...new Set(words.filter((word) => financialTerms.has(word)))]
  const dates = terms.length ? normalized.match(datePattern) ?? [] : []
  if (dates.length > 2 || (dates.length === 2 && !financialToolSchemas.get_financial_summary.input.safeParse({
    startDate: dates[0], endDate: dates[1],
  }).success)) {
    throw new QueryFailure('invalid_question')
  }
  return { terms, dates }
}
