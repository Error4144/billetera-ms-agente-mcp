const assert = require('node:assert/strict')
const { once } = require('node:events')
const { request } = require('node:http')
const { after, before, test } = require('node:test')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
const { readAgentSettings } = require('../dist/config/settings.js')
const { createHttpServer } = require('../dist/http/server.js')

const expected = { status: 'ok', service: 'ms-agente-mcp' }
let baseUrl = process.env.MCP_TEST_URL
let server

before(async () => {
  if (!baseUrl) {
    const settings = readAgentSettings({ NODE_ENV: 'test' })
    server = createHttpServer(settings)
    server.listen(0, settings.host)
    await once(server, 'listening')
    baseUrl = `http://${settings.host}:${server.address().port}`
  }
})

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
})

test('la ruta REST devuelve el estado y distingue rutas y métodos inválidos', async () => {
  const health = await fetch(new URL('/health', baseUrl))
  assert.equal(health.status, 200)
  assert.deepEqual(await health.json(), expected)

  const wrongMethod = await fetch(new URL('/health', baseUrl), { method: 'POST' })
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.get('allow'), 'GET')
  assert.deepEqual(await wrongMethod.json(), { error: 'Método no permitido' })

  const missing = await fetch(new URL('/missing', baseUrl))
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'Ruta no encontrada' })
})

test('la consulta REST sin proveedor configurado devuelve 503 sin datos financieros', async () => {
  const response = await fetch(new URL('/agent/query', baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Saldo disponible' }),
  })
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), {
    error: { code: 'llm_unavailable', message: 'El proveedor de IA no está disponible o configurado.' },
  })
})

test('un cliente MCP oficial inicializa, descubre y ejecuta diagnostico', async (t) => {
  const client = new Client({ name: 'prueba-ms-agente-mcp', version: '0.1.0' })
  const transport = new StreamableHTTPClientTransport(new URL('/mcp', baseUrl))
  t.after(() => client.close())
  await client.connect(transport)

  assert.equal(client.getServerVersion()?.name, expected.service)
  assert.equal(transport.sessionId, undefined)
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(({ name }) => name).sort(), ['diagnostico', 'get_balance', 'get_financial_summary'])
  assert.equal(tools[0].inputSchema.additionalProperties, false)

  const result = await client.callTool({ name: 'diagnostico' })
  assert.equal(result.isError, undefined)
  assert.deepEqual(result.structuredContent, expected)
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(expected) }])

  const invalid = await client.callTool({ name: 'diagnostico', arguments: { inesperado: true } })
  assert.equal(invalid.isError, true)
  assert.match(invalid.content[0].text, /Input validation error/)

  const balance = await client.callTool({ name: 'get_balance' })
  const summary = await client.callTool({
    name: 'get_financial_summary', arguments: { startDate: '2026-11-01', endDate: '2026-11-30' },
  })
  for (const result of [balance, summary]) {
    assert.equal(result.isError, true)
    assert.equal(result.structuredContent, undefined)
    assert.deepEqual(result.content, [{ type: 'text', text: 'Las consultas financieras están deshabilitadas.' }])
  }
})

test('MCP rechaza un Origin de navegador y un Host fuera de la lista', async () => {
  const forbiddenOrigin = await fetch(new URL('/mcp', baseUrl), {
    method: 'POST',
    headers: { Origin: 'https://externo.invalid' },
  })
  assert.equal(forbiddenOrigin.status, 403)
  assert.doesNotMatch(await forbiddenOrigin.text(), /externo\.invalid/)

  await new Promise((resolve, reject) => {
    const call = request(new URL('/mcp', baseUrl), { headers: { Host: 'externo.invalid' } }, (response) => {
      response.resume()
      response.once('error', reject)
      response.once('end', () => resolve(response.statusCode))
    })
    call.once('error', reject)
    call.end()
  }).then((statusCode) => assert.equal(statusCode, 403))
})

test('MCP devuelve errores para SSE, JSON inválido y cuerpos demasiado grandes', async () => {
  const mcpUrl = new URL('/mcp', baseUrl)
  const readStream = await fetch(mcpUrl, { headers: { Accept: 'text/event-stream' } })
  assert.equal(readStream.status, 405)
  assert.equal(readStream.headers.get('allow'), 'POST')
  await readStream.json()

  const headers = { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' }
  const malformed = await fetch(mcpUrl, { method: 'POST', headers, body: '{dato-privado' })
  assert.equal(malformed.status, 400)
  const error = await malformed.json()
  assert.equal(error.error.code, -32700)
  assert.doesNotMatch(JSON.stringify(error), /dato-privado/)

  const oversized = await fetch(mcpUrl, { method: 'POST', headers, body: ' '.repeat(64 * 1024 + 1) })
  assert.equal(oversized.status, 413)
  await oversized.json()
})
