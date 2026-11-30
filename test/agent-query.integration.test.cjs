const assert = require('node:assert/strict')
const { once } = require('node:events')
const { test } = require('node:test')
const { setTimeout: delay } = require('node:timers/promises')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { readAgentSettings } = require('../dist/config/settings.js')
const { createHttpServer } = require('../dist/http/server.js')
const { OpenAiLlmProvider } = require('../dist/llm/openai-provider.js')

const balanceQuestion = '¿Cuánto dinero tengo disponible?'
const summaryQuestion = 'Resume mis ingresos y gastos del 2026-11-01 al 2026-11-30.'
const balanceCall = { id: 'call-balance', name: 'get_balance', arguments: '{}' }
const mockSettings = { NODE_ENV: 'test', FINANCIAL_DATA_MODE: 'mock', LLM_PROVIDER: 'mock' }

async function start(t, env = mockSettings, provider) {
  const settings = readAgentSettings(env)
  const server = createHttpServer(settings, provider)
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())))
  server.listen(0, settings.host)
  await once(server, 'listening')
  return `http://${settings.host}:${server.address().port}`
}

function post(url, payload, headers = {}) {
  return fetch(new URL('/agent/query', url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  })
}

async function assertError(response, status, code) {
  assert.equal(response.status, status)
  assert.match(response.headers.get('content-type'), /application\/json/)
  const data = await response.json()
  assert.equal(data.error.code, code)
  assert.ok(data.error.message)
  return data
}

test('flujo REST con MCP oficial para saldo y resumen', async (t) => {
  const list = t.mock.method(Client.prototype, 'listTools')
  const call = t.mock.method(Client.prototype, 'callTool')
  const externalUrl = process.env.MCP_AGENT_TEST_URL
  const url = externalUrl ?? await start(t)

  const balance = await post(url, { question: balanceQuestion })
  assert.equal(balance.status, 200)
  const balanceData = await balance.json()
  assert.deepEqual(balanceData, {
    answer: 'Aquí tienes los datos de tu billetera. Saldo disponible: 10.000 CLP. Ingresos: 20.000 CLP. Gastos: 10.000 CLP. Datos simulados.',
    source: 'simulated', llmSource: 'simulated', toolsUsed: ['get_balance'], currency: 'CLP',
  })
  t.diagnostic(`saldo ${JSON.stringify(balanceData)}`)

  const summary = await post(url, { question: summaryQuestion })
  assert.equal(summary.status, 200)
  const summaryData = await summary.json()
  assert.deepEqual(summaryData, {
    answer: 'Aquí tienes los datos de tu billetera. Del 2026-11-01 al 2026-11-30, el balance fue de 12.000 CLP. Ingresos: 20.000 CLP. Gastos: 8.000 CLP. Movimientos: 4. Gastos por categoría: alimentacion (6.500 CLP), transporte (1.500 CLP). Datos simulados.',
    source: 'simulated', llmSource: 'simulated', toolsUsed: ['get_financial_summary'], currency: 'CLP',
  })
  t.diagnostic(`resumen ${JSON.stringify(summaryData)}`)

  if (!externalUrl) {
    assert.equal(list.mock.callCount(), 2)
    assert.deepEqual(call.mock.calls.map(({ arguments: args }) => args[0]), [
      { name: 'get_balance', arguments: {} },
      { name: 'get_financial_summary', arguments: { startDate: '2026-11-01', endDate: '2026-11-30' } },
    ])
  }
})

test('responde sin cifras cuando faltan fechas o se pide una acción fuera de alcance', async (t) => {
  const url = await start(t)
  for (const question of ['Resume los gastos del mes', '¿Cuál es la capital de Chile?', 'Borra los gastos de mi billetera']) {
    const response = await post(url, { question })
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.match(result.answer, /No dispongo de información/)
    assert.deepEqual(result.toolsUsed, [])
    assert.equal(result.source, null)
    assert.equal(result.llmSource, 'simulated')
  }
})

test('valida JSON, pregunta, límites de tamaño, medio y método', async (t) => {
  const url = await start(t)
  for (const payload of [null, [], {}, { question: '  ' }, { question: 12 }, { question: 'a'.repeat(1001) },
    { question: balanceQuestion, accountId: 'demo-empty' }, { question: balanceQuestion, baseUrl: 'https://invalid.example' },
    { question: 'Resumen del 2026-02-30 al 2026-01-01' }, { question: 'Resumen del 2026-11-30 al 2026-11-01' },
  ]) {
    await assertError(await post(url, payload), 400, 'invalid_question')
  }

  const endpoint = new URL('/agent/query', url)
  const invalidJson = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{dato-privado',
  })
  const invalid = await assertError(invalidJson, 400, 'invalid_json')
  assert.doesNotMatch(JSON.stringify(invalid), /dato-privado/)
  await assertError(await post(url, { question: 'a'.repeat(8192) }), 413, 'body_too_large')
  const oversizedStream = new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.alloc(4096, 'x'))
      controller.enqueue(Buffer.alloc(4097, 'y'))
      controller.close()
    },
  })
  await assertError(await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: oversizedStream, duplex: 'half',
  }), 413, 'body_too_large')
  await assertError(await post(url, { question: balanceQuestion }, { 'Content-Type': 'text/plain' }), 415, 'unsupported_media_type')
  const method = await fetch(endpoint)
  assert.equal(method.headers.get('allow'), 'POST')
  await assertError(method, 405, 'method_not_allowed')
})

test('rechaza acceso a otra cuenta y cabeceras de identidad u Origin no verificables', async (t) => {
  const provider = { source: 'simulated', complete: t.mock.fn() }
  const url = await start(t, mockSettings, provider)
  await assertError(await post(url, { question: 'Dame el saldo de la cuenta demo-negative' }), 403, 'forbidden')
  await assertError(await post(url, { question: 'Quiero el saldo de otra cuenta' }), 403, 'forbidden')
  await assertError(await post(url, { question: balanceQuestion }, { 'X-Account-Id': 'demo-empty' }), 403, 'forbidden')
  await assertError(await post(url, { question: balanceQuestion }, { 'X-User-Id': 'fake-user' }), 403, 'forbidden')
  await assertError(await post(url, { question: balanceQuestion }, { Origin: 'https://externo.invalid' }), 403, 'forbidden')
  assert.equal(provider.complete.mock.callCount(), 0)
})

test('falta de configuración y falta de autorización para datos reales son explícitas', async (t) => {
  const disabled = await start(t, {})
  await assertError(await post(disabled, { question: balanceQuestion }), 503, 'llm_unavailable')
  assert.equal((await fetch(new URL('/health', disabled))).status, 200)

  const provider = { source: 'real', complete: t.mock.fn() }
  const production = await start(t, { NODE_ENV: 'production' }, provider)
  await assertError(await post(production, { question: balanceQuestion }, { Authorization: 'Bearer no-verificado' }), 403, 'forbidden')
  assert.equal(provider.complete.mock.callCount(), 0)
})

test('interrumpe el proveedor al alcanzar el plazo global', async (t) => {
  const complete = t.mock.fn(async (_request, signal) => delay(3000, { calls: [] }, { signal }))
  const url = await start(t, { ...mockSettings, LLM_TIMEOUT_MS: '600' }, { source: 'simulated', complete })
  await assertError(await post(url, { question: balanceQuestion }), 504, 'query_timeout')
  assert.equal(complete.mock.callCount(), 1)
  assert.equal(complete.mock.calls[0].arguments[1].aborted, true)
})

test('convierte errores de proveedor en HTTP 503 sin exponer su contenido', async (t) => {
  const provider = { source: 'simulated', async complete() { throw new Error('contenido privado') } }
  const url = await start(t, mockSettings, provider)
  const data = await assertError(await post(url, { question: balanceQuestion }), 503, 'llm_unavailable')
  assert.doesNotMatch(JSON.stringify(data), /contenido privado/)
})

test('bloquea herramientas desconocidas y argumentos del modelo fuera del contrato', async (t) => {
  const call = t.mock.method(Client.prototype, 'callTool')
  const plans = [
    { ...balanceCall, name: 'transfer_money' },
    { ...balanceCall, name: 'diagnostico' },
    { ...balanceCall, arguments: '{' },
    { ...balanceCall, arguments: '{"accountId":"demo-negative"}' },
    { ...balanceCall, arguments: '0' },
    { ...balanceCall, id: 'id/inválido' },
    { ...balanceCall, name: 'get_financial_summary', arguments: '{"startDate":"2026-11-02","endDate":"2026-11-30"}' },
  ]
  let next = 0
  const url = await start(t, mockSettings, {
    source: 'simulated', async complete() { return { content: null, calls: [plans[next++]] } },
  })
  for (const plan of plans) {
    const question = plan.name === 'get_financial_summary' ? summaryQuestion : balanceQuestion
    await assertError(await post(url, { question }), 502, 'invalid_tool_call')
  }
  assert.equal(call.mock.callCount(), 0)
})

test('una consulta ejecuta un máximo de una herramienta y dos turnos', async (t) => {
  const call = t.mock.method(Client.prototype, 'callTool')
  const complete = t.mock.fn(async () => ({ content: null, calls: [balanceCall] }))
  const url = await start(t, mockSettings, { source: 'simulated', complete })
  await assertError(await post(url, { question: balanceQuestion }), 502, 'iteration_limit')
  assert.equal(complete.mock.callCount(), 2)
  assert.equal(call.mock.callCount(), 1)

  const parallel = await start(t, mockSettings, {
    source: 'simulated', async complete() { return { content: null, calls: [balanceCall, balanceCall] } },
  })
  await assertError(await post(parallel, { question: balanceQuestion }), 502, 'iteration_limit')
  assert.equal(call.mock.callCount(), 1)
})

test('limita las consultas simultáneas y libera los cupos al terminar', async (t) => {
  const ready = Promise.withResolvers()
  const release = Promise.withResolvers()
  let inProgress = 0
  const provider = {
    source: 'simulated',
    async complete() {
      if (++inProgress === 4) ready.resolve()
      await release.promise
      return { content: null, calls: [] }
    },
  }
  const url = await start(t, mockSettings, provider)
  const active = Array.from({ length: 4 }, () => post(url, { question: balanceQuestion }))
  const timeout = AbortSignal.timeout(3000)
  try {
    await Promise.race([ready.promise, once(timeout, 'abort').then(() => { throw new Error('No se ocuparon los cupos') })])
    await assertError(await post(url, { question: balanceQuestion }), 429, 'too_many_queries')
  } finally {
    release.resolve()
    for (const response of await Promise.all(active)) {
      assert.equal(response.status, 200)
      await response.json()
    }
  }
  const response = await post(url, { question: balanceQuestion })
  assert.equal(response.status, 200)
  await response.json()
})

test('Chat Completions envía solo contexto proyectado y agregados, y el servidor descarta cifras del modelo', async (t) => {
  const wire = []
  const provider = new OpenAiLlmProvider({ baseUrl: 'https://provider.invalid/v1', apiKey: 'test-only-key', model: 'test-model' },
    async (url, request) => {
      wire.push({ url, request, payload: JSON.parse(request.body) })
      return Response.json({ choices: [{ message: wire.length === 1 ? {
        content: null, tool_calls: [{ id: balanceCall.id, type: 'function', function: { name: balanceCall.name, arguments: '{}' },
          extra_content: { google: { thought_signature: 'ignored-metadata' } } }],
      } : { content: 'Tienes 99999999 CLP, según yo.' } }] })
    })
  const url = await start(t, mockSettings, provider)
  const response = await post(url, { question: 'Dame el saldo, mi correo es privado@example.invalid y mi clave es secreta-solo-pruebas' },
    { Authorization: 'Bearer identidad-ejemplo' })
  assert.equal(response.status, 200)
  const result = await response.json()
  assert.equal(result.llmSource, 'real')
  assert.equal(result.source, 'simulated')
  assert.match(result.answer, /10\.000 CLP/)
  assert.doesNotMatch(result.answer, /99999999/)

  assert.equal(wire.length, 2)
  for (const { url: target, request, payload } of wire) {
    assert.equal(target, 'https://provider.invalid/v1/chat/completions')
    assert.equal(request.redirect, 'error')
    assert.equal(request.headers.Authorization, 'Bearer test-only-key')
    assert.equal(payload.model, 'test-model')
    assert.equal(payload.parallel_tool_calls, false)
    assert.equal(payload.store, false)
    assert.deepEqual(payload.tools.map((tool) => tool.function.name).sort(), ['get_balance', 'get_financial_summary'])
    assert.deepEqual(JSON.parse(payload.messages[1].content), { terms: ['saldo'], dates: [] })
    assert.doesNotMatch(request.body, /privado@example|secreta-solo-pruebas|identidad-ejemplo|test-only-key|demo-account/)
  }
  assert.equal(wire[0].payload.tool_choice, 'auto')
  assert.equal(wire[1].payload.tool_choice, 'none')
  const [assistant, tool] = wire[1].payload.messages.slice(2)
  assert.equal(tool.tool_call_id, assistant.tool_calls[0].id)
  assert.equal(Object.hasOwn(assistant.tool_calls[0], 'extra_content'), false)
  assert.deepEqual(JSON.parse(tool.content), {
    currency: 'CLP', source: 'simulated', totalIncomeClp: 20000, totalExpensesClp: 10000, availableBalanceClp: 10000,
  })
})

test('Gemini omite store y recibe su firma opaca vinculada al resultado MCP', async (t) => {
  const signature = 'fake-test-signature+/='
  const geminiToolCall = {
    id: 'function-call-test', type: 'function', function: { name: 'get_balance', arguments: '{}' },
    extra_content: { google: { thought_signature: signature, unused: 'discarded' } },
  }
  const wire = []
  const provider = new OpenAiLlmProvider({
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiKey: 'test-only-gemini-key', model: 'gemini-3.1-flash-lite',
  }, async (target, request) => {
    wire.push({ target, request, payload: JSON.parse(request.body) })
    return Response.json({ choices: [{ message: wire.length === 1
      ? { content: null, tool_calls: [geminiToolCall] }
      : { content: 'Aquí tienes los datos de tu billetera.' },
    }] })
  })
  const url = await start(t, mockSettings, provider)
  const response = await post(url, { question: balanceQuestion })
  assert.equal(response.status, 200)
  const result = await response.json()
  assert.equal(result.source, 'simulated')
  assert.equal(result.llmSource, 'real')
  assert.deepEqual(result.toolsUsed, ['get_balance'])
  assert.doesNotMatch(JSON.stringify(result), /fake-test-signature|test-only-gemini-key/)

  assert.equal(wire.length, 2)
  for (const { target, request, payload } of wire) {
    assert.equal(target, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions')
    assert.equal(request.headers.Authorization, 'Bearer test-only-gemini-key')
    assert.equal(Object.hasOwn(payload, 'store'), false)
  }
  const [assistant, tool] = wire[1].payload.messages.slice(2)
  assert.deepEqual(assistant.tool_calls, [{ ...geminiToolCall,
    extra_content: { google: { thought_signature: signature } },
  }])
  assert.equal(tool.tool_call_id, geminiToolCall.id)
  assert.equal(JSON.parse(tool.content).availableBalanceClp, 10000)
})

test('maneja JSON, esquemas y estados HTTP inválidos de Chat Completions', async (t) => {
  const replies = [Response.json({ detail: 'privado' }, { status: 429 }), Response.json({ detail: 'privado' }, { status: 503 }),
    new Response('inválido'), Response.json({ choices: [] }),
    Response.json({ choices: [{ message: { content: 'x'.repeat(65536) } }] })]
  const provider = new OpenAiLlmProvider({ baseUrl: 'https://provider.invalid/v1', apiKey: 'test-only-key', model: 'test-model' },
    async () => replies.shift())
  const url = await start(t, mockSettings, provider)
  await assertError(await post(url, { question: balanceQuestion }), 429, 'llm_quota')
  await assertError(await post(url, { question: balanceQuestion }), 503, 'llm_unavailable')
  for (let attempt = 0; attempt < 3; attempt++) {
    await assertError(await post(url, { question: balanceQuestion }), 502, 'invalid_llm_response')
  }
})
