export type QueryFailureCode =
  | 'invalid_question'
  | 'forbidden'
  | 'llm_unavailable'
  | 'llm_quota'
  | 'llm_refused'
  | 'query_timeout'
  | 'invalid_llm_response'
  | 'invalid_tool_call'
  | 'iteration_limit'
  | 'mcp_unavailable'

export class QueryFailure extends Error {
  constructor(readonly code: QueryFailureCode) {
    super(code)
  }
}
