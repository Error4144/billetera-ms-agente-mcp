import { z } from 'zod'
import { LLM_INSTRUCTIONS } from './instructions.js'
import { InvalidLlmResponseError, type LlmProvider, type LlmReply, type LlmRequest } from './provider.js'

interface OpenAiSettings {
  baseUrl: string
  apiKey: string
  model: string
}

const maxResponseBytes = 64 * 1024

const completionSchema = z.object({
  choices: z.array(z.object({
    message: z.object({
      content: z.string().nullish(),
      tool_calls: z.array(z.object({
        id: z.string(),
        type: z.literal('function'),
        function: z.object({ name: z.string(), arguments: z.string() }),
      })).optional(),
    }),
  })).min(1),
})

export class OpenAiLlmProvider implements LlmProvider {
  readonly source = 'real'

  constructor(private readonly settings: OpenAiSettings, private readonly fetchCompletion = fetch) {}

  async complete({ question, tools, result }: LlmRequest, signal: AbortSignal): Promise<LlmReply> {
    const messages: object[] = [
      { role: 'system', content: LLM_INSTRUCTIONS },
      { role: 'user', content: JSON.stringify(question) },
    ]
    if (result) {
      const { id, name, arguments: args } = result.call
      messages.push(
        { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: args } }] },
        { role: 'tool', tool_call_id: id, content: JSON.stringify(result.content) },
      )
    }

    const response = await this.fetchCompletion(`${this.settings.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.settings.apiKey}`, 'Content-Type': 'application/json' },
      redirect: 'error',
      signal,
      body: JSON.stringify({
        model: this.settings.model,
        messages,
        tools: tools.map(({ name, description, inputSchema }) => ({
          type: 'function', function: { name, description, parameters: inputSchema },
        })),
        tool_choice: result ? 'none' : 'auto',
        parallel_tool_calls: false,
        max_completion_tokens: 512,
        store: false,
      }),
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error('Proveedor LLM no disponible')
    }

    const payload = await readCompletion(response, signal)
    const parsed = completionSchema.safeParse(payload)
    if (!parsed.success) throw new InvalidLlmResponseError()

    const message = parsed.data.choices[0].message
    return {
      content: message.content ?? null,
      calls: message.tool_calls?.map(({ id, function: call }) => ({ id, ...call })) ?? [],
    }
  }
}

async function readCompletion(response: Response, signal: AbortSignal): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) throw new InvalidLlmResponseError()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxResponseBytes) {
        await reader.cancel()
        throw new InvalidLlmResponseError()
      }
      chunks.push(value)
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length)))
  } catch {
    signal.throwIfAborted()
    throw new InvalidLlmResponseError()
  } finally {
    reader.releaseLock()
  }
}
