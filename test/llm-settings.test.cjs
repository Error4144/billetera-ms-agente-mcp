const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readLlmSettings } = require('../dist/config/llm-settings.js')

const openai = { LLM_PROVIDER: 'openai', LLM_API_KEY: 'test-key', LLM_MODEL: 'test-model' }

test('valida el proveedor compatible con OpenAI y normaliza la URL base', () => {
  assert.deepEqual(readLlmSettings(openai), {
    provider: 'openai', timeoutMs: 8000, baseUrl: 'https://api.openai.com/v1', apiKey: 'test-key', model: 'test-model',
  })
  assert.equal(readLlmSettings({ ...openai, LLM_BASE_URL: 'https://example.invalid/v2/' }).baseUrl, 'https://example.invalid/v2')
  for (const baseUrl of ['http://example.invalid', 'https://user:secret@example.invalid', 'https://example.invalid/v1?',
    'https://example.invalid/v1#', 'https://example.invalid/v1?secret=hidden', 'https://example.invalid/v1#fragmento', '']) {
    assert.throws(() => readLlmSettings({ ...openai, LLM_BASE_URL: baseUrl }), {
      message: 'LLM_BASE_URL debe ser una URL HTTPS sin credenciales, consulta ni fragmento',
    })
  }
  assert.throws(() => readLlmSettings({ ...openai, LLM_API_KEY: '' }), /requiere LLM_API_KEY y LLM_MODEL/)
  assert.throws(() => readLlmSettings({ ...openai, LLM_MODEL: ' ' }), /requiere LLM_API_KEY y LLM_MODEL/)
})

test('el proveedor simulado exige desarrollo o pruebas y el tiempo límite es acotado', () => {
  assert.deepEqual(readLlmSettings({}), { provider: 'disabled', timeoutMs: 8000 })
  for (const NODE_ENV of ['development', 'test']) {
    assert.equal(readLlmSettings({ NODE_ENV, LLM_PROVIDER: 'mock' }).provider, 'mock')
  }
  for (const NODE_ENV of [undefined, 'staging', 'production']) {
    assert.throws(() => readLlmSettings({ NODE_ENV, LLM_PROVIDER: 'mock' }), /requiere NODE_ENV/)
  }
  assert.throws(() => readLlmSettings({ LLM_PROVIDER: 'real' }), /LLM_PROVIDER debe/)
  assert.equal(readLlmSettings({ LLM_TIMEOUT_MS: '100' }).timeoutMs, 100)
  assert.equal(readLlmSettings({ LLM_TIMEOUT_MS: '30000' }).timeoutMs, 30000)
  for (const timeout of ['99', '30001', '1e3', '100.0', 'no']) {
    assert.throws(() => readLlmSettings({ LLM_TIMEOUT_MS: timeout }), /LLM_TIMEOUT_MS debe/)
  }
})
