import { z } from 'zod'
import { LLM_INSTRUCTIONS } from './instructions.js'
import { InvalidLlmResponseError, LlmQuotaError, LlmRefusalError, type LlmProvider, type LlmReply, type LlmRequest } from './provider.js'

interface OpenAiSettings {
  baseUrl: string
  apiKey: string
  model: string
}

const maxResponseBytes = 64 * 1024
const geminiOrigin = 'https://generativelanguage.googleapis.com'
const geminiToolMetadata = z.object({ google: z.object({ thought_signature: z.string().min(1) }) })

const completionSchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullish(),
    message: z.object({
      content: z.string().nullish(),
      refusal: z.string().nullish(),
      tool_calls: z.array(z.object({
        id: z.string(),
        type: z.literal('function'),
        function: z.object({ name: z.string(), arguments: z.string() }),
        extra_content: z.unknown().optional(),
      })).optional(),
    }),
  })).min(1),
})

export class OpenAiLlmProvider implements LlmProvider {
  readonly source = 'real'
  readonly name: 'gemini' | 'openai'
  private readonly usesGemini: boolean

  constructor(private readonly settings: OpenAiSettings, private readonly fetchCompletion = fetch) {
    this.usesGemini = URL.parse(settings.baseUrl)?.origin === geminiOrigin
    this.name = this.usesGemini ? 'gemini' : 'openai'
  }

  async complete({ question, tools, result, requiredTool }: LlmRequest, signal: AbortSignal): Promise<LlmReply> {
    const messages: object[] = [
      { role: 'system', content: LLM_INSTRUCTIONS },
      { role: 'user', content: JSON.stringify(question) },
    ]
    if (result) {
      const { id, name, arguments: args, thoughtSignature } = result.call
      const toolCall = {
        id,
        type: 'function',
        function: { name, arguments: args },
        // Gemini vincula la firma opaca a la llamada que produjo el resultado.
        extra_content: this.usesGemini && thoughtSignature
          ? { google: { thought_signature: thoughtSignature } }
          : undefined,
      }
      messages.push(
        { role: 'assistant', content: null, tool_calls: [toolCall] },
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
        reasoning_effort: this.usesGemini && this.settings.model === 'gemini-3.1-flash-lite' ? 'minimal' : undefined,
        messages,
        tools: tools.map(({ name, description, inputSchema }) => ({
          type: 'function', function: { name, description, parameters: inputSchema },
        })),
        tool_choice: result ? 'none' : requiredTool ? { type: 'function', function: { name: requiredTool } } : 'auto',
        parallel_tool_calls: false,
        max_completion_tokens: 512,
        store: this.usesGemini ? undefined : false,
      }),
    })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 429) throw new LlmQuotaError()
      throw new Error('Proveedor LLM no disponible')
    }

    const payload = await readCompletion(response, signal)
    const parsed = completionSchema.safeParse(payload)
    if (!parsed.success) throw new InvalidLlmResponseError()

    const choice = parsed.data.choices[0]
    const message = choice.message
    if (message.refusal || choice.finish_reason === 'content_filter') throw new LlmRefusalError()
    return {
      content: message.content ?? null,
      calls: message.tool_calls?.map(({ id, function: call, extra_content }) => {
        if (!this.usesGemini) return { id, ...call }
        const metadata = geminiToolMetadata.safeParse(extra_content)
        return metadata.success
          ? { id, ...call, thoughtSignature: metadata.data.google.thought_signature }
          : { id, ...call }
      }) ?? [],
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
