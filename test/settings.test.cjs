const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readAgentSettings } = require('../dist/config/settings.js')

test('usa loopback y deja los datos financieros deshabilitados por defecto', () => {
  assert.deepEqual(readAgentSettings({}), {
    host: '127.0.0.1',
    port: 3000,
    allowedMcpHosts: ['localhost', '127.0.0.1', '[::1]'],
    financialDataMode: 'disabled',
    llm: { provider: 'disabled', timeoutMs: 8000 },
    auth: { mode: 'off' },
  })
})

test('acepta un bind explícito y normaliza los hosts permitidos', () => {
  const settings = readAgentSettings({
    HTTP_HOST: '0.0.0.0',
    HTTP_PORT: '65535',
    MCP_ALLOWED_HOSTS: ' MS-AGENTE-MCP, [::1] ',
  })
  assert.equal(settings.host, '0.0.0.0')
  assert.equal(settings.port, 65535)
  assert.deepEqual(settings.allowedMcpHosts, ['ms-agente-mcp', '[::1]'])
})

test('rechaza configuración inválida sin incluir valores del entorno en los errores', () => {
  for (const [key, value] of [
    ['HTTP_HOST', 'https://privado.invalid'],
    ['HTTP_PORT', '0'],
    ['HTTP_PORT', '65536'],
    ['MCP_ALLOWED_HOSTS', 'localhost:3000'],
    ['MCP_ALLOWED_HOSTS', ''],
    ['FINANCIAL_DATA_MODE', 'desconocido'],
  ]) {
    assert.throws(() => readAgentSettings({ [key]: value }), { message: new RegExp(`^${key} `) })
  }
})

test('solo permite activar el adaptador simulado en desarrollo o pruebas', () => {
  for (const NODE_ENV of ['development', 'test']) {
    assert.equal(readAgentSettings({ NODE_ENV, FINANCIAL_DATA_MODE: 'mock' }).financialDataMode, 'mock')
  }
  for (const NODE_ENV of ['production', 'staging', undefined]) {
    assert.throws(() => readAgentSettings({ NODE_ENV, FINANCIAL_DATA_MODE: 'mock' }), /requiere NODE_ENV/)
  }
  assert.equal(readAgentSettings({ NODE_ENV: 'production' }).financialDataMode, 'disabled')
})

test('usa solo una cuenta ficticia seleccionada por configuración del servidor', () => {
  const env = { NODE_ENV: 'test', FINANCIAL_DATA_MODE: 'mock' }
  assert.equal(readAgentSettings(env).mockAccountId, 'demo-account')
  assert.equal(readAgentSettings({ ...env, FINANCIAL_MOCK_ACCOUNT_ID: 'demo-negative' }).mockAccountId, 'demo-negative')
  assert.throws(() => readAgentSettings({ ...env, FINANCIAL_MOCK_ACCOUNT_ID: 'desconocida' }), /cuenta ficticia conocida/)
  assert.throws(() => readAgentSettings({ ...env, FINANCIAL_MOCK_ACCOUNT_ID: '' }), /cuenta ficticia conocida/)
})
