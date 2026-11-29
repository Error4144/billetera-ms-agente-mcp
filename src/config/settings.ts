import { isIP } from 'node:net'

export const SERVICE_INFO = { name: 'ms-agente-mcp', version: '0.1.0' } as const

export interface AgentSettings {
  host: string
  port: number
  allowedMcpHosts: readonly string[]
  financialDataMode: 'disabled' | 'mock'
}

export class SettingsError extends Error {}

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
  if (financialDataMode !== 'disabled' && financialDataMode !== 'mock') {
    throw new SettingsError('FINANCIAL_DATA_MODE debe ser disabled o mock')
  }
  if (financialDataMode === 'mock' && env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test') {
    throw new SettingsError('FINANCIAL_DATA_MODE=mock requiere NODE_ENV=development o NODE_ENV=test')
  }

  return { host, port, allowedMcpHosts, financialDataMode }
}

function isBracketedIPv6(value: string): boolean {
  return value.startsWith('[') && value.endsWith(']') && isIP(value.slice(1, -1)) === 6
}
