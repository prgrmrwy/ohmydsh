import { requirePristineJudgeParent } from './judge-parent.js'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { isAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import { verifyJudgeRequest, judgeSystemText } from './judge-gate.js'
export interface BoundaryProtocol { provider: string; model: string; effort?: string; schema: unknown; prompt: string }

export function installJudgeBoundary(ctx: Context, parent: Agent, childId: SessionId, protocol: BoundaryProtocol, budget?: { claim(): void }): { checked(): number; dispose(): void } {
  let registered: Agent | undefined
  let started = false
  let checked = 0
  let closed = false
  ctx.on('agent/created', ({ agent, source }) => {
    if (agent.id !== childId && agent.session.header.parentSession !== parent.id) return undefined
    requirePristineJudgeParent(parent)
    if (closed) throw new Error('Judge creation window closed')
    if (registered) throw new Error('Judge creation window already claimed')
    if (agent.id !== childId || source !== 'startup' || ctx.agents.get(agent.id) !== agent) throw new Error('Judge creation identity mismatch')
    registered = agent
    agent.ctx.systemPrompt.section({ name: 'memex-eval:complete-judge', order: 0, text: judgeSystemText, interpolate: false, complete: true })
    agent.ctx.systemPrompt.suppressRuntimeContext()
    agent.ctx.tools.guard(execution => execution.name === 'structured_output' ? undefined : 'Judge may only submit structured_output')
    return undefined
  })
  // The runtime publishes this edge after admitting the live child and before delivering its prompt.
  ctx.on('subagent/start', info => {
    if (info.id === childId) {
      started = !closed && registered !== undefined && ctx.agents.get(childId) === registered
        && info.local && info.provider === 'spawn' && info.parentSessionId === parent.id
    }
  })
  ctx.on('llm/stream', function (request, next) {
    if (request.sessionId !== childId) return next()
    const child = registered
    if (closed || !child || !isAgentLoopRequest(request) || ctx.agents.get(childId) !== child || ctx.agents.get(parent.id) !== parent) throw new Error('Judge exact live identity mismatch')
    const { session } = child
    if (session.header.parentSession !== parent.id) throw new Error('Judge direct parent mismatch')
    const descriptor = session.snapshotEvents().find((event): event is SessionEvent<'subagent/descriptor'> =>
      event.type === 'subagent/descriptor' && session.isOwnSeq(event.seq))
    if (!started || session.header.origin !== 'subagent' || descriptor?.data.version !== 3
      || descriptor.data.mode !== 'continuable' || descriptor.data.provider !== 'spawn') throw new Error('Judge delegation source unproven')
    if (ctx.subagents.rootOf(child) !== parent || ctx.subagents.rootOf(parent) !== parent) throw new Error('Judge exact live identity mismatch')
    requirePristineJudgeParent(parent)
    // 0.2.1 injects the committed working directory as a required runtime-context line;
    // bind it to this child's own directory, which must still equal the judge parent's.
    const directories = ctx.get('workingDirectory' as never) as { get(session: unknown): string } | undefined
    const directory = directories?.get(child.session)
    if (directory !== undefined && directory !== directories!.get(parent.session)) throw new Error('Judge working directory mismatch')
    verifyJudgeRequest(request, protocol, parent.id, directory)
    budget?.claim()
    checked++
    return next()
  })
  return { checked: () => checked, dispose: () => { closed = true } }
}
