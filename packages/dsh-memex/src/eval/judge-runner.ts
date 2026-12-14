import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { randomUUID } from 'node:crypto'
import { installJudgeBoundary, type BoundaryProtocol } from './judge-boundary.js'
import { requirePristineJudgeParent } from './judge-parent.js'
import { runBoundedJudge } from './judge-lifetime.js'

/** Preset the judge parent is mounted with (registered-judge.ts): tool presentation only, no tools. */
const JUDGE_PRESET = 'memex-eval-judge'
const busy = new WeakSet<Agent>()

export async function runHostJudge(ctx: Context, parent: Agent, protocol: BoundaryProtocol, signal: AbortSignal, timeoutMs: number, budget?: { claim(): void }): Promise<unknown> {
  if (busy.has(parent)) throw new Error('Judge parent already in use')
  requirePristineJudgeParent(parent)
  const subagents = ctx.get('subagents')
  if (!subagents) throw new Error('Judge spawn service unavailable')
  const childId = SessionId(`session-${randomUUID()}`)
  busy.add(parent)
  let boundary: ReturnType<typeof installJudgeBoundary> | undefined
  let gate: ReturnType<Context['plugin']> | undefined
  try {
    gate = ctx.plugin({ name: 'memex-eval-judge-request', inject: ['agents', 'subagents'], apply(child: Context) { boundary = installJudgeBoundary(child, parent, childId, protocol, budget) } })
    await gate
    const installed = boundary
    if (!installed) throw new Error('Judge request boundary unavailable')
    requirePristineJudgeParent(parent)
    const routing = ctx.get('autoModelRouting' as never) as { call(operation: 'state' | 'setMode', payload: unknown): Promise<unknown> } | undefined
    if (!routing) throw new Error('Judge routing service unavailable')
    const payload = { sessionId: parent.id, mode: 'MANUAL' }
    const acknowledged = await routing.call('setMode', payload) as { mode?: unknown } | null
    const actual = await routing.call('state', { sessionId: parent.id }) as { mode?: unknown } | null
    if (acknowledged?.mode !== 'MANUAL' || actual?.mode !== 'MANUAL') throw new Error('Judge parent MANUAL readback mismatch; child not spawned')
    requirePristineJudgeParent(parent)
    return await runBoundedJudge(signal, timeoutMs, async childSignal => {
      // DSH 0.2.1 removed `toolFilter` from start requests (it would be silently
      // ignored). The empty tool surface is now expressed by the judge preset,
      // which carries only tool presentation; naming it explicitly keeps the
      // child tool-less even if the parent's generation ever changed.
      const run = await subagents.startActivation({
        provider: 'spawn', label: 'memex-eval-judge', signal: childSignal, delivery: 'caller',
        parent, childId, prompt: [{ type: 'text', text: protocol.prompt }], agentPreset: JUDGE_PRESET,
        agentOptions: { provider: protocol.provider, model: protocol.model, maxTokens: 2048,
          ...(protocol.effort === undefined ? {} : { reasoningEffort: ReasoningEffortId(protocol.effort) }) },
        outputSchema: protocol.schema as ObjectJsonSchema, maxDepth: 1,
      })
      return {
        result: run.result.then(result => {
          if (run.childId !== childId || result.stopReason !== 'completed' || result.structured === undefined || installed.checked() === 0) throw new Error('Judge structured result unavailable')
          return result.structured
        }),
        dispose: () => run.dispose(),
      }
    })
  } finally {
    boundary?.dispose()
    try { await gate?.dispose() } finally { busy.delete(parent) }
  }
}
