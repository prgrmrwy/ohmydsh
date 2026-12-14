import { isDeepStrictEqual } from 'node:util'
export const judgeSystemText = 'You are an AI agent powered by DeepSeek Harness.\n\nWhen you have your final answer, you MUST report it by calling the `structured_output` tool with arguments matching its parameter schema exactly. Do not finish with a plain text answer: only the tool call counts as your result.'
export const judgeDelegationText = 'You are a delegated subagent: your permission scope was fixed when you were started and cannot be widened from inside this session — operations that require approval are rejected automatically. When the task needs access beyond that scope, do not retry the denied operation; state the limitation in your reply so the delegating agent can handle it.'
const runtimeContextHeader = 'Current runtime context. This snapshot supersedes earlier runtime-context snapshots.\n\n'
/**
 * DSH 0.2.1 `workingDirectory` contributes a `required` runtime-context line that
 * `suppressRuntimeContext()` cannot remove; the optional subagent-delegation line is
 * suppressed. `workingDirectory` is the judge child's committed directory read from
 * that service, so the accepted text is still one exact string, never a pattern.
 */
export function judgeRuntimeContextTexts(workingDirectory?: string): string[] {
  const texts = [`${runtimeContextHeader}${judgeDelegationText}`]
  if (workingDirectory !== undefined) texts.push(`${runtimeContextHeader}Current working directory: ${JSON.stringify(workingDirectory)}.`)
  return texts
}
export function verifyJudgeMessages(messages: unknown, prompt: string, parentId: string, workingDirectory?: string): void {
  if (!Array.isArray(messages)) throw new Error('Invalid judge messages')
  let prompts = 0
  for (const message of messages as { role?: string; source?: { kind?: string }; content?: { type: string; text?: string }[] }[]) {
    const kind = message.source?.kind
    if (kind === 'agent-message') {
      // The official local runtime wraps the initial task as a relay from the verified tree root (lead).
      if (message.role !== 'user' || !isDeepStrictEqual(message.source, { kind, form: 'relay', senderSessionId: parentId })
        || !isDeepStrictEqual(message.content, [{ type: 'text', text: 'Agent lead sent a message: ' }, { type: 'text', text: prompt }])) throw new Error('Judge prompt mismatch')
      prompts++
    } else if (kind === 'system-prompt') {
      if (message.role !== 'system' || !isDeepStrictEqual(message.content, [{ type: 'text', text: judgeSystemText }])) throw new Error('Invalid judge system text')
    } else if (kind === 'runtime-context') {
      if (message.role !== 'user' || !judgeRuntimeContextTexts(workingDirectory).some(expected => isDeepStrictEqual(message.content, [{ type: 'text', text: expected }]))) throw new Error('Invalid judge runtime context')
    } else if (kind === 'time-context') {
      const source = message.source as { form?: string; sections?: { text?: unknown }[] }
      const text = source.sections?.[0]?.text
      // A fresh judge has no browser RPC timezone or preceding message.
      const clock = /^Time sampled while preparing turn 1, step 1: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}\[(?:UTC|[A-Za-z][A-Za-z0-9_+.-]*(?:\/[A-Za-z0-9_+.-]+)+)\]\nBrowser time zone for this request: unavailable\. Ask the user to clarify otherwise-unqualified dates and times\.\nElapsed since the preceding model-visible message: unavailable\.$/
      if (message.role !== 'user' || typeof text !== 'string' || !clock.test(text) || source.form !== 'snapshot'
        || !isDeepStrictEqual(message.content, [{ type: 'text', text: `<system-reminder>\n${text}\n</system-reminder>` }])
        || !isDeepStrictEqual(source.sections, [{ name: 'time-context', text }])) throw new Error('Invalid judge time context')
    } else throw new Error(`Forbidden judge message source: ${kind}`)
    if (!Array.isArray(message.content) || message.content.some(block => block.type !== 'text' || typeof block.text !== 'string')) throw new Error('Judge accepts text messages only')
  }
  if (prompts !== 1) throw new Error('Judge requires exactly one frozen prompt')
}
export interface JudgeProtocol { provider: string; model: string; effort?: string; schema: unknown; prompt: string }

/** Pure predicate for the root listener; the listener must also bind exact live child/owner and loop marker. */
export function verifyJudgeRequest(request: unknown, protocol: JudgeProtocol, parentId: string, workingDirectory?: string): void {
  if (!request || typeof request !== 'object') throw new Error('Invalid judge request')
  const value = request as Record<string, unknown>
  if (!Number.isSafeInteger(value.maxTokens) || (value.maxTokens as number) <= 0 || (value.maxTokens as number) > 2048) throw new Error('Judge output token limit mismatch')
  if (value.provider !== protocol.provider || value.model !== protocol.model || value.reasoningEffort !== protocol.effort) throw new Error('Judge route mismatch')
  if (value.system !== undefined) throw new Error('Judge request context mismatch')
  verifyJudgeMessages(value.messages, protocol.prompt, parentId, workingDirectory)
  if (!Array.isArray(value.tools) || value.tools.length !== 1) throw new Error('Judge tool surface mismatch')
  const tool = value.tools[0] as Record<string, unknown>
  if (tool.name !== 'structured_output' || !isDeepStrictEqual(tool.parameters, protocol.schema)) throw new Error('Judge output schema mismatch')
  // No unverified route-projection history can override the audited declaration.
  if (value.toolHistory !== undefined && !isDeepStrictEqual(value.toolHistory, { tools: value.tools, updates: [] })) throw new Error('Unverified judge tool history')
}
