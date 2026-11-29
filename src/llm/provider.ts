import type { Tool } from '@modelcontextprotocol/sdk/types.js'

export type LlmTool = Pick<Tool, 'name' | 'description' | 'inputSchema'>

export interface LlmToolCall {
  id: string
  name: string
  arguments: string
  thoughtSignature?: string
}

export interface LlmRequest {
  question: { terms: readonly string[]; dates: readonly string[] }
  tools: readonly LlmTool[]
  result?: { call: LlmToolCall; content: Record<string, unknown> }
}

export interface LlmReply {
  content: string | null
  calls: readonly LlmToolCall[]
}

export interface LlmProvider {
  readonly source: 'simulated' | 'real'
  complete(request: LlmRequest, signal: AbortSignal): Promise<LlmReply>
}

export class InvalidLlmResponseError extends Error {}
