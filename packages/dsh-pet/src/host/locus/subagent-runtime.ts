import { randomUUID } from 'node:crypto'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AttachmentStore, PromptContentPart } from '@deepseek-ai/dsh-attachment'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, type Session } from '@deepseek-ai/dsh-session'
import type { SubagentPromptRequestId, SubagentRunInfo, SubagentRuntime } from '@deepseek-ai/dsh-subagent'
import type { LocusChildCompensationPort, LocusChildProofPort, LocusContentBlock, LocusHostContextLike, LocusInboxPort, LocusSubagentActivation, LocusSubagentPort } from './child.js'

type Runtime = Pick<SubagentRuntime, 'startActivation' | 'getProvider' | 'rootOf' | 'listDescendants' | 'prompt'>
type ReadAgent = (id: SessionId) => Agent | undefined

function isDirectChild(header: Session['header'] | undefined, parentId: string, childId: string): boolean {
  return header?.id === childId && header.origin === 'subagent' && header.parentSession === parentId
}

function isExactParent(runtime: Pick<Runtime, 'rootOf'>, getAgent: ReadAgent, parent: Agent): boolean {
  return getAgent(parent.id) === parent && parent.session.id === parent.id &&
    parent.session.header.id === parent.id && runtime.rootOf(parent) === parent
}

function isExactChild(runtime: Pick<Runtime, 'rootOf'>, getAgent: ReadAgent, parent: Agent, child: Agent, childId: SessionId): boolean {
  return child !== parent && child.id === childId && child.session.id === childId &&
    getAgent(childId) === child && isDirectChild(child.session.header, parent.id, childId) &&
    isExactParent(runtime, getAgent, parent) && runtime.rootOf(child) === parent
}

function createChildProof(ctx: LocusHostContextLike, runtime: Pick<Runtime, 'listDescendants'>, getAgent: ReadAgent): LocusChildProofPort {
  return {
    async findChild(parentSessionId, childSessionId, signal) {
      const result = await runtime.listDescendants(SessionId(parentSessionId), signal)
      if (!Array.isArray(result)) throw new Error('Locus descendant catalog is unavailable')
      const matches = result.filter(row => row.id === childSessionId)
      if (matches.length === 0) return undefined
      const [match] = matches
      if (matches.length !== 1 || match?.kind !== 'child' || match.mode !== 'continuable' ||
        match.parentId !== parentSessionId || match.depth !== 1) {
        throw new Error('Locus direct child catalog evidence is inconsistent')
      }
      const id = SessionId(childSessionId)
      const persistence = ctx.get?.('sessionPersistence') as {
        stat(id: SessionId, options?: { signal?: AbortSignal }): Promise<{ header: Session['header'] } | undefined>
      } | undefined
      const header = getAgent(id)?.session.header ?? (await persistence?.stat(id, signal === undefined ? undefined : { signal }))?.header
      if (!isDirectChild(header, parentSessionId, childSessionId)) {
        throw new Error('Locus child header does not prove official delegation from its bound parent')
      }
      return { parentSessionId, childSessionId }
    },
  }
}

async function browserPromptContent(ctx: LocusHostContextLike, prompt: readonly LocusContentBlock[], signal: AbortSignal): Promise<PromptContentPart[]> {
  const content: PromptContentPart[] = []
  for (const part of prompt) {
    if (part.type === 'text') {
      content.push({ type: 'text', text: part.text })
    } else if (part.type === 'image') {
      const attachments = ctx.get?.('attachments') as Pick<AttachmentStore, 'readImage'> | undefined
      if (attachments === undefined) throw new Error('Locus image storage is unavailable')
      const { ref, data } = await attachments.readImage(part.attachment, signal)
      content.push({ type: 'image', data: Buffer.from(data).toString('base64'), mediaType: ref.mediaType })
    } else {
      throw new Error('Unsupported Locus prompt content')
    }
  }
  return content
}

/** Adapt the official Host prompt and recheck lineage before calling its ID-addressed API. */
export function adaptLocusInboxPort(subagents: unknown, host?: LocusHostContextLike): LocusInboxPort | undefined {
  const runtime = subagents as Pick<Runtime, 'prompt' | 'rootOf' | 'listDescendants'> | undefined
  if (typeof runtime?.prompt !== 'function' || typeof runtime.rootOf !== 'function' ||
    typeof runtime.listDescendants !== 'function') return undefined
  return {
    async queuePrompt(parent, childId, prompt, source, signal, fenceBeforeQueue) {
      if (source.kind !== 'user') throw new Error('Unsupported Locus inbox source')
      const ctx = host ?? parent.ctx as unknown as LocusHostContextLike
      const agents = ctx.get?.('agents') as { get: ReadAgent } | undefined
      if (agents === undefined) throw new Error('Locus agent registry is unavailable')
      const getAgent = agents.get.bind(agents)
      const id = SessionId(childId)
      const content = await browserPromptContent(ctx, prompt, signal)
      const proof = await createChildProof(ctx, runtime, getAgent).findChild(parent.id, id, signal)
      if (fenceBeforeQueue !== undefined && !await fenceBeforeQueue()) {
        throw new Error('Locus delivery binding changed before queue admission')
      }
      const liveChild = getAgent(id)
      if (proof === undefined || !isExactParent(runtime, getAgent, parent) ||
        (liveChild !== undefined && !isExactChild(runtime, getAgent, parent, liveChild, id))) {
        throw new Error('Locus prompt target identity is unproven')
      }
      signal.throwIfAborted()
      const receipt = await runtime.prompt({
        childSessionId: id,
        requestId: randomUUID() as SubagentPromptRequestId,
        delivery: 'queue',
        content,
      }, signal)
      return receipt.messageId
    },
  }
}

export const LOCUS_ACTIVATION_CLEANUP_UNPROVEN = 'LOCUS_ACTIVATION_CLEANUP_UNPROVEN'

/** Keep creation authority on the exact Agent object published by this start call. */
export function createLocusActivationPorts(ctx: LocusHostContextLike, runtime: Runtime, getAgent: ReadAgent) {
  const owned = new WeakMap<Agent, { readonly parent: Agent; readonly activation: LocusSubagentActivation }>()
  const initialRelays = new WeakMap<object, string>()
  const compensation: LocusChildCompensationPort = {
    async release({ parent, childId, signal }) {
      signal.throwIfAborted()
      const id = SessionId(childId)
      if (!isExactParent(runtime, getAgent, parent)) throw new Error('Locus activation parent is no longer current')
      const child = getAgent(id)
      if (child === undefined) return
      const entry = owned.get(child)
      if (entry?.parent !== parent || !isExactChild(runtime, getAgent, parent, child, id)) {
        throw new Error('Locus activation is not the current owned instance')
      }
      if (child.inbox.nextTurn.length > 0 || child.inbox.nextStep.length > 0) {
        throw new Error('Locus activation has pending input')
      }
      await entry.activation.dispose()
      if (getAgent(id) !== undefined) throw new Error('Locus child is still live after activation disposal')
    },
  }
  const subagent: LocusSubagentPort = {
    getProvider: name => runtime.getProvider(name),
    async startActivation(spec) {
      const { childId, parent, provider } = spec
      if (!isExactParent(runtime, getAgent, parent) || getAgent(childId) !== undefined) {
        throw new Error('Locus child reservation or parent is no longer current')
      }
      let started: Agent | undefined
      const stopStarted = ctx.on!('subagent/start', (value: unknown) => {
        const edge = value as SubagentRunInfo | undefined
        if (edge?.id !== childId || edge.local !== true || edge.parentSessionId !== parent.id || edge.provider !== provider) return
        const child = getAgent(childId)
        try {
          if (started === undefined && child !== undefined && isExactChild(runtime, getAgent, parent, child, childId)) started = child
        } catch {
          // An unverified start never supplies cleanup or first-claim authority.
        }
      })
      let inserted = false
      const stopInserted = ctx.on!('agent/inbox/inserted', (value: unknown) => {
        const event = value as { agent: Agent; message: UserMessage } | undefined
        if (started === undefined || event?.agent !== started || inserted) return
        inserted = true
        const source = event.message.source
        // The official start holds the same per-child lock as prompt/sendMessage
        // through this insertion. Other senders cannot enter this creation window.
        if (source?.kind === 'agent-message' && source.form === 'relay' && source.senderSessionId === parent.id) {
          initialRelays.set(started, event.message.id)
        }
      })
      try {
        const activation = await runtime.startActivation(spec)
        // The receipt only grants authority over the local object published by this call.
        if (started !== undefined && activation.childId === childId) owned.set(started, { parent, activation })
        if (started === undefined || typeof activation.messageId !== 'string' || activation.messageId.length === 0 ||
          initialRelays.get(started) !== activation.messageId || activation.childId !== childId) {
          void activation.result.catch(() => undefined)
          await compensation.release({ parent, childId, signal: new AbortController().signal })
          throw new Error('Locus first prompt receipt does not match its observed relay')
        }
        return activation
      } catch (error) {
        // On rejected start there is no activation receipt. The runtime owns its
        // own rollback. A still-live child means cleanup cannot be confirmed.
        if (getAgent(childId) !== undefined) {
          throw Object.assign(new Error('Locus activation cleanup is unproven', { cause: error }), {
            code: LOCUS_ACTIVATION_CLEANUP_UNPROVEN,
          })
        }
        // Even an unclaimed insertion rules out a pre-admission retry as text.
        if (inserted) throw new Error('Locus activation failed after inbox insertion', { cause: error })
        throw error
      } finally {
        stopInserted()
        stopStarted()
      }
    },
  }
  return {
    subagent,
    compensation,
    proof: createChildProof(ctx, runtime, getAgent),
    isInitialRelay: (agent: unknown, messageId: string): boolean =>
      typeof agent === 'object' && agent !== null && initialRelays.get(agent) === messageId,
  }
}
