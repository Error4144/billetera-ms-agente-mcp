import { isIP } from 'node:net'
import { readFileSync } from 'node:fs'
import { DEFAULT_MOCK_ACCOUNT_ID, isMockAccount } from '../adapters/mock-financial-data-source.js'
import { readInternalAuthSettings, type InternalAuthSettings } from './internal-auth-settings.js'
import { GEMINI_BASE_URL, readLlmSettings, SettingsError, type LlmSettings } from './llm-settings.js'

export { SettingsError } from './llm-settings.js'

export const SERVICE_INFO = { name: 'ms-agente-mcp', version: '0.1.0' } as const

export type AgentSettings = {
  host: string
  port: number
  allowedMcpHosts: readonly string[]
  llm: LlmSettings
  auth: InternalAuthSettings
  tls?: { ca: Buffer; cert: Buffer; key: Buffer }
} & (
  | { financialDataMode: 'disabled' }
  | { financialDataMode: 'mock'; mockAccountId?: string }
  | { financialDataMode: 'synthetic' }
)

const localHosts = ['localhost', '127.0.0.1', '[::1]']
const hostnamePattern = /^[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)*$/

export function readAgentSettings(env: NodeJS.ProcessEnv): AgentSettings {
  const host = env.HTTP_HOST ?? '127.0.0.1'
  if (host !== 'localhost' && !isIP(host)) {
    throw new SettingsError('HTTP_HOST debe ser localhost o una dirección IP')
  }

  const rawPort = env.HTTP_PORT ?? '3000'
  const port = Number(rawPort)
  if (!/^[1-9]\d{0,4}$/.test(rawPort) || port > 65535) {
    throw new SettingsError('HTTP_PORT debe ser un entero entre 1 y 65535')
  }

  const allowedMcpHosts = env.MCP_ALLOWED_HOSTS?.split(',').map((value) => value.trim().toLowerCase()) ?? localHosts
  if (allowedMcpHosts.some((value) => !hostnamePattern.test(value) && !isBracketedIPv6(value))) {
    throw new SettingsError('MCP_ALLOWED_HOSTS debe contener hosts separados por comas, sin esquema ni puerto')
  }

  const financialDataMode = env.FINANCIAL_DATA_MODE ?? 'disabled'
  if (financialDataMode !== 'disabled' && financialDataMode !== 'mock' && financialDataMode !== 'synthetic') {
    throw new SettingsError('FINANCIAL_DATA_MODE debe ser disabled, mock o synthetic')
  }
  const llm = readLlmSettings(env)
  const auth = readInternalAuthSettings(env)
  const tls = readTls(env)
  const base = { host, port, allowedMcpHosts, llm, auth, ...(tls && { tls }) }
  if (financialDataMode === 'disabled') return { ...base, financialDataMode }
  if (financialDataMode === 'synthetic') {
    if (!tls || auth.mode !== 'jwt' || llm.provider === 'mock' ||
      (llm.provider === 'openai' && (llm.baseUrl !== GEMINI_BASE_URL || !/^gemini-[a-z0-9.-]+$/.test(llm.model)))) {
      throw new SettingsError('El asistente sintético requiere mTLS, JWT y el endpoint oficial de Gemini si está habilitado')
    }
    return { ...base, financialDataMode }
  }
  if (env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test') {
    throw new SettingsError('FINANCIAL_DATA_MODE=mock requiere NODE_ENV=development o NODE_ENV=test')
  }
  if (llm.provider === 'openai' && auth.mode === 'off' && !localHosts.includes(host) && host !== '::1') {
    throw new SettingsError('El LLM externo con datos simulados requiere loopback o INTERNAL_AUTH_MODE=jwt')
  }
  if (auth.mode === 'jwt') return { ...base, financialDataMode }

  const mockAccountId = env.FINANCIAL_MOCK_ACCOUNT_ID ?? DEFAULT_MOCK_ACCOUNT_ID
  if (!isMockAccount(mockAccountId)) {
    throw new SettingsError('FINANCIAL_MOCK_ACCOUNT_ID debe identificar una cuenta ficticia conocida')
  }

  return { ...base, financialDataMode, mockAccountId }
}

function readTls(env: NodeJS.ProcessEnv) {
  const { AGENT_TLS_CA_FILE: ca, AGENT_TLS_CERT_FILE: cert, AGENT_TLS_KEY_FILE: key } = env
  if (!ca && !cert && !key) return undefined
  if (!ca || !cert || !key) throw new SettingsError('Configura los tres archivos AGENT_TLS_*')
  try { return { ca: readFileSync(ca), cert: readFileSync(cert), key: readFileSync(key) } }
  catch { throw new SettingsError('No se pudieron leer los archivos TLS del agente') }
}

function isBracketedIPv6(value: string): boolean {
  return value.startsWith('[') && value.endsWith(']') && isIP(value.slice(1, -1)) === 6
}
