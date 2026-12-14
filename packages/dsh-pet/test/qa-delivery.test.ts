/**
 * QA delivery: an admitted group message becomes one child turn.
 *
 * Feedback follows the accepted message and its owning turn.
 */

import { MessageId, type UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, type Session } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QaDelivery } from '../src/host/qa/delivery.js'
import type { LarkInboundEvent } from '../src/host/channel/event.js'
import type { LarkClient } from '../src/host/channel/lark.js'
import type { LiveAgentLike, SubagentSeam } from '../src/host/qa/subagents.js'
import type { PetChatBinding } from '../src/host/spec.js'
import { qaScopeKeyOf } from '../src/host/qa/occupancy.js'
import { openPetHarness, type PetHarness } from './harness.js'

let harness: PetHarness | undefined

afterEach(async () => {
  await harness?.close()
  harness = undefined
})

const QA_CHAT = 'oc_qagroup00000000000000000000000'
const CHILD = 'session-child'
const PARENT = 'session-source'
const ASKER = 'ou_asker00000000000000000000000'

/** The qa binding under test. */
function qaBinding(overrides: Partial<PetChatBinding> = {}): PetChatBinding {
  return {
    chatId: QA_CHAT,
    chatType: 'group',
    kind: 'qa',
    chatName: '答疑 · 登录问题',
    qaChildSessionId: CHILD,
    qaParentSessionId: PARENT,
    qaOrigin: 'created',
    activeTaskId: LIVE_TASK,
    boundBy: 'user',
    boundAt: 1,
    ...overrides,
  }
}

/** The Task id every served binding in this suite points at. */
const LIVE_TASK = 'task-live'

/**
 * Give the harness the live Task that makes a binding SERVED.
 *
 * A row on its own is not a served group: `/unbind` and panel archiving both
 * leave the row behind and retire the Task, so delivery decides on the Task.
 * A fixture that wrote only the row would describe a released group and keep
 * passing even after delivery correctly stopped answering it.
 */
async function withLiveTask(h: PetHarness): Promise<void> {
  const scopeKey = qaScopeKeyOf(PARENT)
  await h.repository.createTask({
    id: LIVE_TASK,
    scopeKey,
    epoch: await h.repository.allocateEpoch(scopeKey),
    sourceKind: 'qa-chat',
    sourceId: QA_CHAT,
    sourceAvailability: 'available',
    executorSessionId: CHILD,
    status: 'idle',
    createdAt: 1,
    updatedAt: 1,
    revision: 0,
  })
  await h.repository.putChatBinding(qaBinding())
}

/** One admitted group question. */
function event(overrides: Partial<LarkInboundEvent> = {}): LarkInboundEvent {
  return {
    type: 'im.message.receive_v1',
    message_id: 'om_q1',
    chat_id: QA_CHAT,
    chat_type: 'group',
    message_type: 'text',
    content: '@bot 这个报错怎么解',
    create_time: '2000',
    sender_id: ASKER,
    sender_type: 'user',
    ...overrides,
  } as LarkInboundEvent
}

interface Harnessed {
  readonly delivery: QaDelivery
  readonly queued: { childId: string; text: string; parentId: string }[]
  readonly reactions: { messageId: string; emoji: string }[]
  readonly removed: string[]
  readonly sent: { chatId: string; text: string }[]
  settle(index: number, reason?: 'completed' | 'aborted', childId?: string, messageId?: string): Promise<void>
}

/** Build a delivery over a harness, with the seam and Lark both faked. */
async function build(
  repositoryHarness: PetHarness,
  options: { resident?: boolean; resumeFails?: boolean; queueFails?: Error; finishBeforeReceipt?: boolean } = {},
): Promise<Harnessed> {
  const queued: { childId: string; text: string; parentId: string }[] = []
  const reactions: { messageId: string; emoji: string }[] = []
  const removed: string[] = []
  const sent: { chatId: string; text: string }[] = []
  let claimed: Parameters<SubagentSeam['onPromptClaimed']>[0]
  let ended: Parameters<SubagentSeam['onTurnEnded']>[0]
  const requests: string[] = []
  const child = { id: SessionId(CHILD) } as Session
  const settle: Harnessed['settle'] = async (index, kind = 'completed', childId = CHILD, messageId = `message-${index}`) => {
    const session = childId === CHILD ? child : { id: SessionId(childId) } as Session
    claimed({
      agent: { id: session.id, session } as LiveAgentLike,
      turn: index + 1,
      message: { id: MessageId(messageId), source: { kind: 'user', rpcId: requests[index] } } as UserMessage,
    })
    ended(session, {
      type: 'turn/end',
      data: { turn: index + 1, reason: kind === 'completed' ? { kind } : { kind, reason: { kind: 'user' } } },
    } as Parameters<typeof ended>[1])
    await new Promise(resolve => setImmediate(resolve))
  }

  const parent = { id: SessionId(PARENT) } as LiveAgentLike
  let parentResident = options.resident !== false
  const seam: SubagentSeam = {
    agents: {
      get: id => parentResident && id === PARENT ? parent : undefined,
      resume: vi.fn(async () => {
        if (options.resumeFails === true) throw new Error('cannot resume')
        parentResident = true
        return { agent: parent, dispose: async () => {} }
      }),
    },
    subagents: { startActivation: vi.fn(), rootOf: vi.fn() },
    onChildStarted: () => () => undefined,
    queuePrompt: vi.fn(async (parent, childId, text, requestId) => {
      if (options.queueFails !== undefined) throw options.queueFails
      queued.push({ childId, text, parentId: parent.id })
      const index = requests.push(requestId) - 1
      if (options.finishBeforeReceipt) await settle(index)
      return MessageId(`message-${index}`)
    }),
    onPromptClaimed: listener => { claimed = listener; return () => undefined },
    onTurnEnded: listener => { ended = listener; return () => undefined },
  }

  const client: LarkClient = {
    addReaction: vi.fn(async (messageId: string, emoji: string) => {
      reactions.push({ messageId, emoji })
      return `reaction-${reactions.length}`
    }),
    removeReaction: vi.fn(async (_messageId: string, reactionId: string) => {
      removed.push(reactionId)
    }),
    listMessages: vi.fn(async () => [
      {
        messageId: 'om_q1',
        senderName: '张三',
        senderId: ASKER,
        text: '这个报错怎么解',
        createTime: '2000',
        position: 1,
      },
    ]),
    listChatBots: vi.fn(async () => []),
    chatName: vi.fn(async () => undefined),
    botReady: vi.fn(async () => true),
    reply: vi.fn(async () => undefined),
    createChat: vi.fn(async () => QA_CHAT),
    sendToChat: vi.fn(async (chatId: string, text: string) => {
      sent.push({ chatId, text })
    }),
  }

  const delivery = new QaDelivery({ repository: repositoryHarness.repository, client, seam })
  return {
    delivery,
    queued,
    reactions,
    removed,
    sent,
    settle,
  }
}

describe('delivering a QA question', () => {
  it('queues the question as a child turn and marks it in progress', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    const f = await build(harness)

    const outcome = await f.delivery.deliver(event(), '这个报错怎么解', qaBinding())

    expect(outcome.kind).toBe('accepted')
    expect(f.queued).toHaveLength(1)
    expect(f.queued[0]?.childId).toBe(CHILD)
    expect(f.queued[0]?.parentId).toBe(PARENT)
    // The asker is named to the child, and the reply target is stated.
    expect(f.queued[0]?.text).toContain('张三')
    expect(f.queued[0]?.text).toContain(QA_CHAT)
    expect(f.queued[0]?.text).toContain('这个报错怎么解')
    // Marked BEFORE queuing: a fast turn can settle inside the queue call.
    expect(f.reactions).toEqual([{ messageId: 'om_q1', emoji: 'OnIt' }])
  })

  it('records the reply binding before queuing', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    const f = await build(harness)

    const outcome = await f.delivery.deliver(event(), 'q', qaBinding())

    const stored =
      outcome.kind === 'accepted'
        ? harness.repository.getInvocationChannel(outcome.invocationId)
        : undefined
    expect(stored?.chatId).toBe(QA_CHAT)
    expect(stored?.triggerMessageId).toBe('om_q1')
    expect(stored?.senderOpenId).toBe(ASKER)
    // Not settled by acceptance: only a settlement event may set this.
    expect(stored?.settledAt).toBeUndefined()
  })

  it('resumes a parent that is no longer resident', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    const f = await build(harness, { resident: false })

    const outcome = await f.delivery.deliver(event(), 'q', qaBinding())

    // The midnight path: the source session stopped being resident hours ago,
    // and the question still has to reach the child.
    expect(outcome.kind).toBe('accepted')
    expect(f.queued).toHaveLength(1)
  })

  it('reports a failed queue without invalidating the binding', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    await harness.repository.putChatBinding(qaBinding())
    const f = await build(harness, { queueFails: new Error('inbox refused') })

    const outcome = await f.delivery.deliver(event(), 'q', qaBinding())

    expect(outcome.kind).toBe('error')
    // A transient inbox failure is not a dead source session: the asker sees
    // a failure mark and the next question tries again.
    expect(harness.repository.getChatBinding(QA_CHAT)?.qaInvalidatedAt).toBeUndefined()
    expect(f.reactions.map(entry => entry.emoji)).toEqual(['OnIt', 'CRY'])
  })
})

describe('settling a QA turn', () => {
  it('replaces the working mark with a done mark', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    const f = await build(harness)
    await f.delivery.deliver(event(), 'q', qaBinding())
    await harness.repository.putChatBinding(qaBinding())

    await f.settle(0)

    expect(f.removed).toEqual(['reaction-1'])
    expect(f.reactions.map(entry => entry.emoji)).toEqual(['OnIt', 'DONE'])
  })

  it('marks an aborted turn as failed', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    const f = await build(harness)
    await f.delivery.deliver(event(), 'q', qaBinding())
    await harness.repository.putChatBinding(qaBinding())

    await f.settle(0, 'aborted')

    expect(f.reactions.map(entry => entry.emoji)).toEqual(['OnIt', 'CRY'])
  })

  it('settles only the question identified by the claim and receipt', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    const f = await build(harness)
    await harness.repository.putChatBinding(qaBinding())
    const first = await f.delivery.deliver(event({ message_id: 'om_q1' }), 'one', qaBinding())
    const second = await f.delivery.deliver(event({ message_id: 'om_q2' }), 'two', qaBinding())

    await f.settle(0)

    const firstId = first.kind === 'accepted' ? first.invocationId : ''
    const secondId = second.kind === 'accepted' ? second.invocationId : ''
    expect(harness.repository.getInvocationChannel(firstId)?.settledAt).toBeDefined()
    expect(harness.repository.getInvocationChannel(secondId)?.settledAt).toBeUndefined()
    await f.settle(1, 'completed', CHILD, 'other-message')
    expect(harness.repository.getInvocationChannel(secondId)?.settledAt).toBeUndefined()
    await f.settle(1)
    expect(harness.repository.getInvocationChannel(secondId)?.settledAt).toBeDefined()
  })

  it('correlates a turn that finishes before the queue returns its receipt', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    const f = await build(harness, { finishBeforeReceipt: true })

    await expect(f.delivery.deliver(event(), 'q', qaBinding())).resolves.toMatchObject({ kind: 'accepted' })
    expect(f.reactions.map(entry => entry.emoji)).toEqual(['OnIt', 'DONE'])
  })

  it('ignores a settlement for a child that is not a QA group', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    const f = await build(harness)
    await f.delivery.deliver(event(), 'q', qaBinding())
    await harness.repository.putChatBinding(qaBinding())

    await f.settle(0, 'completed', 'session-someone-elses-subagent')

    // The host emits this for every subagent, including ones the user started
    // themselves; reacting to those would decorate unrelated messages.
    expect(f.reactions.map(entry => entry.emoji)).toEqual(['OnIt'])
  })

  it('ignores a settlement with nothing pending', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    await harness.repository.putChatBinding(qaBinding())
    const f = await build(harness)

    // The owner talking to the child directly in the GUI, or the creation
    // seed turn: no delivery to mark, and marking anything would be wrong.
    await f.settle(0)

    expect(f.reactions).toHaveLength(0)
    expect(f.removed).toHaveLength(0)
  })
})

describe('a QA binding whose source session is gone', () => {
  it('invalidates and tells the group exactly once', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    await harness.repository.putChatBinding(qaBinding())
    const f = await build(harness, { resident: false, resumeFails: true })

    const first = await f.delivery.deliver(event(), 'q', qaBinding())

    expect(first.kind).toBe('ignored')
    const invalidated = harness.repository.getChatBinding(QA_CHAT)
    expect(invalidated?.qaInvalidatedAt).toBeDefined()
    // Unlike every other refusal in this channel, this one speaks: the bot
    // has been answering here publicly, so silence would just look broken.
    expect(f.sent).toHaveLength(1)
    expect(f.sent[0]?.chatId).toBe(QA_CHAT)

    // A second question after invalidation stays silent — bounded, not spammy.
    const second = await f.delivery.deliver(
      event({ message_id: 'om_q2' }),
      'q2',
      invalidated as never,
    )

    expect(second.kind).toBe('ignored')
    expect(f.sent).toHaveLength(1)
  })

  it('keeps the child pointer so its history stays readable', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    await harness.repository.putChatBinding(qaBinding())
    const f = await build(harness, { resident: false, resumeFails: true })

    await f.delivery.deliver(event(), 'q', qaBinding())

    expect(harness.repository.getChatBinding(QA_CHAT)?.qaChildSessionId).toBe(CHILD)
  })

  it('records the invalidation even when the notice cannot be sent', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    await harness.repository.putChatBinding(qaBinding())
    const f = await build(harness, { resident: false, resumeFails: true })
    vi.spyOn(
      (f.delivery as unknown as { deps: { client: LarkClient } }).deps.client,
      'sendToChat',
    ).mockRejectedValueOnce(new Error('lark down'))

    await f.delivery.deliver(event(), 'q', qaBinding())

    // Fail-soft: a Lark outage must not stop the binding from being recorded
    // as unusable, or the group would keep raising work against a dead source.
    expect(harness.repository.getChatBinding(QA_CHAT)?.qaInvalidatedAt).toBeDefined()
  })
})


describe('every question restates the working directory', () => {
  it('carries the stored execution root into each prompt', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    const bound = qaBinding({
      qaExecutionRoot: '/repo/.worktrees/pet-2',
      qaBranch: 'ws/pet-2',
      qaRepositoryRoot: '/repo',
    })
    await harness.repository.putChatBinding(bound)
    const f = await build(harness)

    await f.delivery.deliver(event(), 'q1', bound)
    await f.delivery.deliver(event({ message_id: 'om_q2' }), 'q2', bound)

    // Restated on EVERY question, not just the seed: a standing constraint
    // mentioned once drifts out of attention as the conversation grows, and
    // this one decides whether work lands in the task branch or the main
    // checkout.
    expect(f.queued).toHaveLength(2)
    for (const entry of f.queued) {
      expect(entry.text).toContain('/repo/.worktrees/pet-2')
      expect(entry.text).toContain('ws/pet-2')
    }
  })

  it('omits the directory section for an unbound source session', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    await harness.repository.putChatBinding(qaBinding())
    const f = await build(harness)

    await f.delivery.deliver(event(), 'q', qaBinding())

    expect(f.queued[0]?.text).not.toContain('受管执行目录')
  })
})

describe('a released binding stops answering', () => {
  it('ignores questions once the Task is archived', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    await harness.repository.putChatBinding(qaBinding())
    const f = await build(harness)
    // Prove it answers first, so the second half cannot pass vacuously.
    const before = await f.delivery.deliver(event(), 'q1', qaBinding())
    expect(before.kind).toBe('accepted')

    await harness.repository.archiveTask(LIVE_TASK)
    const after = await f.delivery.deliver(event({ message_id: 'om_q2' }), 'q2', qaBinding())

    // THE regression `/unbind` exposed: the binding row survives on purpose
    // (it points at a child whose history stays readable), so delivery must
    // decide on the Task. Reading the row alone kept a released group
    // answering — and kept exempting strangers from the allowlist.
    expect(after).toEqual({ kind: 'ignored', reason: 'qa binding released' })
    expect(f.queued).toHaveLength(1)
  })

  it('refuses a stale binding or a message from a different chat', async () => {
    harness = await openPetHarness()
    await withLiveTask(harness)
    const f = await build(harness)
    await expect(f.delivery.deliver(event({ chat_id: 'oc-other' }), 'q', qaBinding())).resolves.toMatchObject({ kind: 'ignored' })
    await expect(f.delivery.deliver(event(), 'q', qaBinding({ boundAt: 2 }))).resolves.toMatchObject({ kind: 'ignored' })
    expect(f.queued).toEqual([])
    expect(f.reactions).toEqual([])
  })

  it('ignores questions when the binding points at no Task', async () => {
    harness = await openPetHarness()
    const orphan = { ...qaBinding() }
    delete (orphan as { activeTaskId?: string }).activeTaskId
    await harness.repository.putChatBinding(orphan)
    const f = await build(harness)

    const outcome = await f.delivery.deliver(event(), 'q', orphan)

    expect(outcome).toEqual({ kind: 'ignored', reason: 'qa binding released' })
  })
})
