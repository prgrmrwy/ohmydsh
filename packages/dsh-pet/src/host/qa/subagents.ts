import type { Agent, AgentHandle, ResumeAgentOptions } from '@deepseek-ai/dsh-agent'
import type { MessageId, UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, type Session, type SessionEvent, type SessionId as BrandedSessionId } from '@deepseek-ai/dsh-session'
import type { SessionQueryEngine } from '@deepseek-ai/dsh-session-query'
import type { SubagentPromptRequestId, SubagentRunInfo, SubagentRuntime } from '@deepseek-ai/dsh-subagent'

export type LiveAgentLike = Agent

export interface AgentsPortLike {
  get(sessionId: BrandedSessionId): LiveAgentLike | undefined
  resume(options: ResumeAgentOptions): Promise<AgentHandle>
}

export type SubagentsPortLike = Pick<SubagentRuntime, 'startActivation' | 'rootOf' | 'listDescendants' | 'prompt'>

export type QueueHostPrompt = (
  parent: LiveAgentLike,
  childId: BrandedSessionId,
  text: string,
  requestId: string,
  signal: AbortSignal,
  stillAuthorized?: () => boolean,
) => Promise<MessageId>

export interface PromptClaim {
  readonly agent: Agent
  readonly message: UserMessage
  readonly turn: number
}

export interface SubagentSeam {
  readonly agents: AgentsPortLike
  readonly subagents: Pick<SubagentsPortLike, 'startActivation' | 'rootOf'>
  readonly queuePrompt: QueueHostPrompt
  readonly onChildStarted: (listener: (info: SubagentRunInfo) => void) => () => void
  readonly onPromptClaimed: (listener: (claim: PromptClaim) => void) => () => void
  readonly onTurnEnded: (listener: (session: Session, event: Extract<SessionEvent, { type: 'turn/end' }>) => void) => () => void
}

export type SeamProbe =
  | { readonly available: true; readonly seam: SubagentSeam }
  | { readonly available: false; readonly diagnostic: string }

export const FORK_PROVIDER = 'fork'

export interface HostContextLike {
  get?(name: string): unknown
  on?(event: string, listener: (...args: unknown[]) => void): () => void
}

/** Probe optional capabilities so a partially assembled host can still load Pet. */
export function probeSubagentSeam(ctx: HostContextLike): SeamProbe {
  const agents = ctx.get?.('agents') as AgentsPortLike | undefined
  if (typeof agents?.get !== 'function' || typeof agents.resume !== 'function') {
    return { available: false, diagnostic: '此 DSH Host 未装配 agents 服务' }
  }
  const subagents = ctx.get?.('subagents') as SubagentsPortLike | undefined
  if (typeof subagents?.startActivation !== 'function' || typeof subagents.rootOf !== 'function') {
    return { available: false, diagnostic: '此 DSH Host 未装配 subagents 服务' }
  }
  if (typeof subagents.prompt !== 'function' || typeof subagents.listDescendants !== 'function') {
    return { available: false, diagnostic: '此 DSH Host 缺少 subagents.prompt 或 listDescendants' }
  }
  const query = ctx.get?.('sessionQuery') as Pick<SessionQueryEngine, 'observeSession'> | undefined
  if (typeof query?.observeSession !== 'function') {
    return { available: false, diagnostic: '此 DSH Host 缺少 sessionQuery.observeSession' }
  }
  if (typeof ctx.on !== 'function') {
    return { available: false, diagnostic: '此 DSH Host 不支持事件订阅' }
  }
  const on = ctx.on.bind(ctx)

  return {
    available: true,
    seam: {
      agents,
      subagents,
      queuePrompt: async (parent, childId, text, requestId, signal, stillAuthorized) => {
        signal.throwIfAborted()
        if (agents.get(parent.id) !== parent) throw new Error('QA parent identity could not be verified')
        const entries = await subagents.listDescendants(parent.id, signal)
        const matches = entries.filter(entry => entry.id === childId)
        const entry = matches[0]
        if (matches.length !== 1 || entry?.kind !== 'child' || entry.parentId !== parent.id ||
          entry.depth !== 1 || entry.mode !== 'continuable') {
          throw new Error('QA child is absent from its direct parent catalog')
        }
        using child = await query.observeSession(childId, { signal, projectionMode: 'none' })
        if (child.header.id !== childId || child.header.origin !== 'subagent' ||
          child.header.parentSession !== parent.id || agents.get(parent.id) !== parent) {
          throw new Error('QA child or parent identity could not be verified')
        }
        const root = subagents.rootOf(parent)
        const resident = agents.get(childId)
        if (resident !== undefined && (resident.id !== childId ||
          resident.session.header.origin !== 'subagent' || resident.session.header.parentSession !== parent.id ||
          subagents.rootOf(resident) !== root)) {
          throw new Error('QA resident child identity could not be verified')
        }
        signal.throwIfAborted()
        if (stillAuthorized?.() === false) throw new Error('QA binding changed before delivery')
        const receipt = await subagents.prompt({
          childSessionId: childId,
          requestId: requestId as SubagentPromptRequestId,
          delivery: 'queue',
          content: [{ type: 'text', text }],
        }, signal)
        if (typeof receipt?.messageId !== 'string' || receipt.messageId.trim() === '') {
          throw new Error('QA child did not return an accepted message id')
        }
        return receipt.messageId
      },
      onChildStarted: listener => on('subagent/start', info => listener(info as SubagentRunInfo)),
      onPromptClaimed: listener => on('agent/inbox/claimed', claim => listener(claim as PromptClaim)),
      onTurnEnded: listener => on('session/event', (session, payload) => {
        const event = payload as SessionEvent
        if (event.type === 'turn/end') listener(session as Session, event)
      }),
    },
  }
}

/** Resolve the exact parent object, resuming its persisted session when cold. */
export async function resolveLiveParent(
  seam: SubagentSeam,
  parentSessionId: string,
): Promise<LiveAgentLike | undefined> {
  const id = SessionId(parentSessionId)
  const resident = seam.agents.get(id)
  if (resident !== undefined) return resident.id === id ? resident : undefined
  try {
    const { agent } = await seam.agents.resume({ resumeSessionId: id })
    return agent.id === id && seam.agents.get(id) === agent ? agent : undefined
  } catch {
    const current = seam.agents.get(id)
    return current?.id === id ? current : undefined
  }
}
