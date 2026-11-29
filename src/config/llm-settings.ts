export type LlmSettings = { timeoutMs: number } & (
  | { provider: 'disabled' | 'mock' }
  | { provider: 'openai'; apiKey: string; baseUrl: string; model: string }
)

export class SettingsError extends Error {}

export function readLlmSettings(env: NodeJS.ProcessEnv): LlmSettings {
  const provider = env.LLM_PROVIDER ?? 'disabled'
  const rawTimeout = env.LLM_TIMEOUT_MS ?? '8000'
  const timeoutMs = Number(rawTimeout)
  if (!/^\d{3,5}$/.test(rawTimeout) || timeoutMs < 100 || timeoutMs > 30000) {
    throw new SettingsError('LLM_TIMEOUT_MS debe ser un entero entre 100 y 30000')
  }
  if (provider === 'disabled') return { provider, timeoutMs }
  if (provider === 'mock') {
    if (env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test') {
      throw new SettingsError('LLM_PROVIDER=mock requiere NODE_ENV=development o NODE_ENV=test')
    }
    return { provider, timeoutMs }
  }
  if (provider !== 'openai') throw new SettingsError('LLM_PROVIDER debe ser disabled, mock u openai')

  const apiKey = env.LLM_API_KEY?.trim()
  const model = env.LLM_MODEL?.trim()
  if (!apiKey || !model) throw new SettingsError('LLM_PROVIDER=openai requiere LLM_API_KEY y LLM_MODEL')

  const url = URL.parse(env.LLM_BASE_URL ?? 'https://api.openai.com/v1')
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.href.includes('?') || url.href.includes('#')) {
    throw new SettingsError('LLM_BASE_URL debe ser una URL HTTPS sin credenciales, consulta ni fragmento')
  }

  return { provider, timeoutMs, apiKey, model, baseUrl: url.href.replace(/\/+$/, '') }
}
