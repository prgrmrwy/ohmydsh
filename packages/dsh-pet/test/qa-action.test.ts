/**
 * The QA group transaction: fork, create, bind — or leave nothing behind.
 *
 * These pin the failure paths rather than the happy one, because that is
 * where the design's promises live: a binding must never exist without its
 * child, and a group must never be exempt from the allowlist before all three
 * steps have landed.
 */

import { MessageId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { SubagentRunId, type SubagentRunInfo } from '@deepseek-ai/dsh-subagent'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createQaGroup, forkQaChild, qaGroupName } from '../src/host/qa/action.js'
import type { LarkClient } from '../src/host/channel/lark.js'
import type { LiveAgentLike, SubagentSeam } from '../src/host/qa/subagents.js'
import { openPetHarness, type PetHarness } from './harness.js'

let harness: PetHarness | undefined

afterEach(async () => {
  await harness?.close()
  harness = undefined
})

const OWNER = 'ou_322ec1d3cd062f04bc2b1f4ba1eff8e9'
const SOURCE_SESSION = 'session-source'
const CREATED_CHAT = 'oc_created000000000000000000000000'

/** A live parent Agent as the seam hands it around. */
function liveAgent(id = SOURCE_SESSION): LiveAgentLike {
  return { id: SessionId(id) } as LiveAgentLike
}

interface SeamStub {
  readonly seam: SubagentSeam
  readonly started: { childId?: string; label: string }[]
  readonly drained: string[]
  readonly agents: Map<string, LiveAgentLike>
}

/** A seam whose behaviour each test can bend. */
function seamStub(
  options: {
    resident?: boolean
    resumeFails?: boolean
    startFails?: Error
  } = {},
): SeamStub {
  const started: { childId?: string; label: string }[] = []
  const drained: string[] = []
  const agents = new Map<string, LiveAgentLike>()
  let publish: ((info: SubagentRunInfo) => void) | undefined
  const stub: SeamStub = {
    started,
    drained,
    agents,
    seam: {
      agents: {
        get: id => {
          if (!agents.has(id) && options.resident !== false && !started.some(child => child.childId === id)) {
            agents.set(id, liveAgent(id))
          }
          return agents.get(id)
        },
        resume: vi.fn(async ({ resumeSessionId }) => {
          if (options.resumeFails === true) throw new Error('cannot resume')
          const agent = liveAgent(resumeSessionId)
          agents.set(resumeSessionId, agent)
          return { agent, dispose: async () => {} }
        }),
      },
      subagents: {
        startActivation: vi.fn(async spec => {
          if (options.startFails !== undefined) throw options.startFails
          const childId = spec.childId ?? SessionId('child-generated')
          started.push({ childId, label: spec.label })
          agents.set(childId, {
            id: childId,
            session: { header: { parentSession: spec.parent.id, origin: 'subagent' } },
          } as LiveAgentLike)
          publish?.({ id: childId, runId: SubagentRunId('qa-run'), provider: spec.provider, local: true, parentSessionId: spec.parent.id })
          return {
            childId, name: 'qa', messageId: MessageId('qa-seed'),
            result: Promise.resolve({ output: [], stopReason: 'completed' as const }),
            dispose: async () => { drained.push(childId); agents.delete(childId) },
          }
        }),
        rootOf: agent => agents.get(agent.session?.header.parentSession ?? agent.id)!,
      },
      onChildStarted: listener => { publish = listener; return () => { publish = undefined } },
      queuePrompt: vi.fn(async () => MessageId('message-1')),
      onPromptClaimed: () => () => undefined,
      onTurnEnded: () => () => undefined,
    },
  }
  return stub
}

/** A Lark client whose group creation each test can bend. */
function larkStub(options: { createFails?: Error } = {}): LarkClient {
  return {
    addReaction: vi.fn(async () => 'reaction-1'),
    removeReaction: vi.fn(async () => undefined),
    listMessages: vi.fn(async () => []),
    listChatBots: vi.fn(async () => []),
    chatName: vi.fn(async () => undefined),
    botReady: vi.fn(async () => true),
    reply: vi.fn(async () => undefined),
    createChat: vi.fn(async () => {
      if (options.createFails !== undefined) throw options.createFails
      return CREATED_CHAT
    }),
    sendToChat: vi.fn(async () => undefined),
  }
}

/** A harness with a bound channel and a configured owner. */
async function ready(): Promise<PetHarness> {
  const created = await openPetHarness()
  await created.repository.putChannelConfig({
    enabled: true,
    botAppId: 'cli_test',
    botOpenId: 'ou_bot0000000000000000000000000000',
    allowOpenIds: [OWNER],
    updatedAt: 1,
  })
  return created
}

describe('the group name', () => {
  it('carries the source session title', () => {
    expect(qaGroupName('排查登录失败')).toBe('答疑 · 排查登录失败')
  })

  it('clips a long title rather than sending an unusable name', () => {
    const name = qaGroupName('x'.repeat(80))
    // Lark caps group names, and a rejected create would fail the whole
    // action for a cosmetic reason.
    expect(name.length).toBeLessThan(40)
    expect(name.endsWith('…')).toBe(true)
  })

  it('falls back when the session has no title', () => {
    expect(qaGroupName(undefined)).toBe('答疑 · DSH')
    expect(qaGroupName('   ')).toBe('答疑 · DSH')
  })
})

describe('creating a QA group', () => {
  it('forks, creates the group and binds the two', async () => {
    harness = await ready()
    const seam = seamStub()
    const client = larkStub()

    const result = await createQaGroup(
      { repository: harness.repository, client, seam: seam.seam },
      { sessionId: SOURCE_SESSION, title: '排查登录失败', workspaceId: 'ws-acme' },
    )

    expect(result.chatId).toBe(CREATED_CHAT)
    expect(seam.started).toHaveLength(1)
    // The child id is Pet-allocated, matching the phase-one habit of
    // preallocating identity before a cross-system write.
    expect(seam.started[0]?.childId).toBe(result.childSessionId)

    const binding = harness.repository.getChatBinding(CREATED_CHAT)
    expect(binding?.kind).toBe('qa')
    expect(binding?.qaChildSessionId).toBe(result.childSessionId)
    expect(binding?.qaParentSessionId).toBe(SOURCE_SESSION)
    // `user`, never `auto`: default routing must not overwrite a binding the
    // user deliberately created.
    expect(binding?.boundBy).toBe('user')

    const task = harness.repository.getTask(result.taskId)
    expect(task?.sourceKind).toBe('qa-chat')
    // The Task's "executor" IS the child: Pet created no session of its own.
    expect(task?.executorSessionId).toBe(result.childSessionId)
    expect(task?.status).toBe('idle')
  })

  it('invites the owner, and makes them the group owner', async () => {
    harness = await ready()
    const seam = seamStub()
    const client = larkStub()

    await createQaGroup(
      { repository: harness.repository, client, seam: seam.seam },
      { sessionId: SOURCE_SESSION },
    )

    // The owner is passed as OWNER as well as invitee: creating as the bot
    // defaults ownership to the bot, which would leave the human unable to
    // rename, invite, remove or disband their own group.
    expect(client.createChat).toHaveBeenCalledWith(expect.any(String), [OWNER], OWNER)
  })

  it('files the child under the source session workspace', async () => {
    harness = await ready()
    const seam = seamStub()
    const attached: { sessionId: string; workspaceId?: string }[] = []

    const result = await createQaGroup(
      {
        repository: harness.repository,
        client: larkStub(),
        seam: seam.seam,
        attachToWorkspace: async (sessionId, workspaceId) => {
          attached.push({ sessionId, ...(workspaceId !== undefined ? { workspaceId } : {}) })
        },
      },
      { sessionId: SOURCE_SESSION, workspaceId: 'ws-acme' },
    )

    expect(attached).toEqual([{ sessionId: result.childSessionId, workspaceId: 'ws-acme' }])
  })

  it('resumes a source session that is not resident', async () => {
    harness = await ready()
    const seam = seamStub({ resident: false })

    await createQaGroup(
      { repository: harness.repository, client: larkStub(), seam: seam.seam },
      { sessionId: SOURCE_SESSION },
    )

    expect(seam.seam.agents.resume).toHaveBeenCalledWith({ resumeSessionId: SOURCE_SESSION })
  })
})

describe('a QA group transaction that fails', () => {
  it('leaves nothing bound when the source session cannot be revived', async () => {
    harness = await ready()
    const seam = seamStub({ resident: false, resumeFails: true })

    await expect(
      createQaGroup(
        { repository: harness.repository, client: larkStub(), seam: seam.seam },
        { sessionId: SOURCE_SESSION },
      ),
    ).rejects.toThrow(/不可用/)

    expect(seam.started).toHaveLength(0)
    expect(harness.repository.listChatBindings()).toHaveLength(0)
  })

  it('releases the child when the group cannot be created', async () => {
    harness = await ready()
    const seam = seamStub()
    const client = larkStub({ createFails: new Error('lark refused') })

    await expect(
      createQaGroup(
        { repository: harness.repository, client, seam: seam.seam },
        { sessionId: SOURCE_SESSION },
      ),
    ).rejects.toThrow(/创建飞书群失败/)

    // Rollback: a child that outlived its failed transaction would sit
    // resident forever with nothing pointing at it.
    expect(seam.drained).toHaveLength(1)
    expect(harness.repository.listChatBindings()).toHaveLength(0)
    expect(harness.repository.listTasks()).toHaveLength(0)
  })

  it('names the orphan group when binding fails after creation', async () => {
    harness = await ready()
    const seam = seamStub()
    const client = larkStub()
    // Force step 3 to fail by occupying the scope the QA Task needs.
    const repository = harness.repository
    vi.spyOn(repository, 'createTask').mockRejectedValueOnce(new Error('scope taken'))

    await expect(
      createQaGroup({ repository, client, seam: seam.seam }, { sessionId: SOURCE_SESSION }),
    ).rejects.toThrow(/请手动删除该群/)

    // The group cannot be un-created, so the error must say so; the child is
    // still released, because a bound-to-nothing child is worse.
    expect(seam.drained).toHaveLength(1)
    expect(repository.getChatBinding(CREATED_CHAT)).toBeUndefined()
  })

  it.each(['parent', 'child'] as const)('does not release a replacement %s on compensation', async replaced => {
    harness = await ready()
    const runtime = seamStub()
    const client = larkStub()
    vi.mocked(client.createChat).mockImplementationOnce(async () => {
      const id = replaced === 'parent' ? SOURCE_SESSION : runtime.started[0]!.childId!
      runtime.agents.set(id, { ...runtime.agents.get(id)! })
      throw new Error('lark refused')
    })
    await expect(createQaGroup({ repository: harness.repository, client, seam: runtime.seam }, {
      sessionId: SOURCE_SESSION,
    })).rejects.toThrow(/无法确认子代理已退出/)
    expect(runtime.drained).toEqual([])
    expect(runtime.agents.has(runtime.started[0]!.childId!)).toBe(true)
    expect(harness.repository.listChatBindings()).toEqual([])
  })

  it('archives an unbound Task and releases only its own child after a binding write fails', async () => {
    harness = await ready()
    const runtime = seamStub()
    const sibling = { ...liveAgent('qa-sibling'), session: { header: { origin: 'subagent', parentSession: SOURCE_SESSION } } } as LiveAgentLike
    runtime.agents.set(sibling.id, sibling)
    vi.spyOn(harness.repository, 'putChatBinding').mockRejectedValueOnce(new Error('write failed'))
    await expect(createQaGroup({ repository: harness.repository, client: larkStub(), seam: runtime.seam }, {
      sessionId: SOURCE_SESSION,
    })).rejects.toThrow(/子代理已退出/)
    expect(runtime.agents.get(sibling.id)).toBe(sibling)
    expect(runtime.drained).toEqual([runtime.started[0]!.childId])
    const [task] = harness.repository.listTasks()
    expect(task?.archivedAt).toBeDefined()
    expect(harness.repository.getChatBinding(CREATED_CHAT)).toBeUndefined()
  })

  it('compensates a reserved activation with an invalid acceptance receipt', async () => {
    harness = await ready()
    const runtime = seamStub()
    const client = larkStub()
    const start = vi.mocked(runtime.seam.subagents.startActivation)
    const original = start.getMockImplementation()!
    start.mockImplementationOnce(async spec => ({ ...await original(spec), messageId: MessageId(' ') }))
    await expect(createQaGroup({ repository: harness.repository, client, seam: runtime.seam }, {
      sessionId: SOURCE_SESSION,
    })).rejects.toThrow(/did not accept the reserved child prompt/)
    expect(runtime.drained).toEqual([runtime.started[0]!.childId])
    expect(client.createChat).not.toHaveBeenCalled()
  })

  it('reports unconfirmed compensation when dispose leaves the child resident', async () => {
    harness = await ready()
    const runtime = seamStub()
    const client = larkStub({ createFails: new Error('lark refused') })
    const start = vi.mocked(runtime.seam.subagents.startActivation)
    const original = start.getMockImplementation()!
    const dispose = vi.fn(async () => undefined)
    start.mockImplementationOnce(async spec => ({ ...await original(spec), dispose }))
    await expect(createQaGroup({ repository: harness.repository, client, seam: runtime.seam }, {
      sessionId: SOURCE_SESSION,
    })).rejects.toThrow(/无法确认子代理已退出/)
    expect(dispose).toHaveBeenCalledOnce()
    expect(runtime.agents.has(runtime.started[0]!.childId!)).toBe(true)
    expect(harness.repository.getChatBinding(CREATED_CHAT)).toBeUndefined()
  })

  it('releases the published activation when creation is cancelled after acceptance', async () => {
    harness = await ready()
    const runtime = seamStub()
    const parent = runtime.seam.agents.get(SessionId(SOURCE_SESSION))!
    const controller = new AbortController()
    const cancelled = new Error('QA action cancelled')
    await expect(forkQaChild({ repository: harness.repository, client: larkStub(), seam: runtime.seam,
      attachToWorkspace: async () => controller.abort(cancelled),
    }, { childId: 'qa-cancelled', label: 'QA', parent, source: { sessionId: SOURCE_SESSION }, signal: controller.signal }))
      .rejects.toBe(cancelled)
    expect(runtime.drained).toEqual(['qa-cancelled'])
  })

  it('refuses when no owner is configured', async () => {
    const created = await openPetHarness()
    harness = created
    await created.repository.putChannelConfig({
      enabled: true,
      botAppId: 'cli_test',
      allowOpenIds: [],
      updatedAt: 1,
    })
    const seam = seamStub()

    await expect(
      createQaGroup(
        { repository: created.repository, client: larkStub(), seam: seam.seam },
        { sessionId: SOURCE_SESSION },
      ),
    ).rejects.toThrow(/allowlist/)

    // Nothing was forked: without a trusted owner there is nobody whose
    // invitations the admission exemption could trust.
    expect(seam.started).toHaveLength(0)
  })
})


describe('the child is told where it may work', () => {
  const WORKTREE = {
    executionRoot: '/repo/.worktrees/pet-2',
    branch: 'ws/pet-2',
    repositoryRoot: '/repo',
  }

  it('states the managed execution root in the seed prompt', async () => {
    harness = await ready()
    const seam = seamStub()
    const start = vi.mocked(seam.seam.subagents.startActivation)

    await createQaGroup(
      { repository: harness.repository, client: larkStub(), seam: seam.seam },
      { sessionId: SOURCE_SESSION, worktree: WORKTREE },
    )

    // A fork copies the parent's `cwd`, which Worktree Session keeps at the
    // REPOSITORY ROOT while the real execution root lives in a binding the
    // child does not inherit. Without this statement the child would take the
    // main checkout for its working directory.
    const seed = start.mock.calls[0]?.[0].prompt[0]
    expect(seed).toHaveProperty('type', 'text')
    const text = seed?.type === 'text' ? seed.text : undefined
    expect(text).toContain('/repo/.worktrees/pet-2')
    expect(text).toContain('ws/pet-2')
    expect(text).toContain('不是你该干活的地方')
  })

  it('persists the execution root on the binding', async () => {
    harness = await ready()

    const result = await createQaGroup(
      { repository: harness.repository, client: larkStub(), seam: seamStub().seam },
      { sessionId: SOURCE_SESSION, worktree: WORKTREE },
    )

    // Stored rather than re-derived per question: a later message must not
    // depend on the worktree plugin still answering.
    const binding = harness.repository.getChatBinding(result.chatId)
    expect(binding?.qaExecutionRoot).toBe('/repo/.worktrees/pet-2')
    expect(binding?.qaBranch).toBe('ws/pet-2')
    expect(binding?.qaRepositoryRoot).toBe('/repo')
  })

  it('says nothing about directories for an unbound source session', async () => {
    harness = await ready()
    const seam = seamStub()
    const start = vi.mocked(seam.seam.subagents.startActivation)

    const result = await createQaGroup(
      { repository: harness.repository, client: larkStub(), seam: seam.seam },
      { sessionId: SOURCE_SESSION },
    )

    // The ordinary non-worktree case: the child works where its cwd points,
    // and inventing a constraint would be wrong.
    const seed = start.mock.calls[0]?.[0].prompt[0]
    expect(seed).toHaveProperty('type', 'text')
    expect(seed?.type === 'text' ? seed.text : undefined).not.toContain('受管执行目录')
    expect(harness.repository.getChatBinding(result.chatId)?.qaExecutionRoot).toBeUndefined()
  })
})


describe('one source session owns at most one QA group', () => {
  it('returns the existing group instead of building another', async () => {
    harness = await ready()
    const seam = seamStub()
    const client = larkStub()
    const deps = { repository: harness.repository, client, seam: seam.seam }

    const first = await createQaGroup(deps, { sessionId: SOURCE_SESSION })
    const second = await createQaGroup(deps, { sessionId: SOURCE_SESSION })

    // The chat id does not exist until the group is created, so a chat-keyed
    // scope could never match an earlier group — every click would build one.
    // Keyed on the source session, the second click is "show me my group".
    expect(second.chatId).toBe(first.chatId)
    expect(second.taskId).toBe(first.taskId)
    expect(second.childSessionId).toBe(first.childSessionId)
    expect(second.reused).toBe(true)
    expect(first.reused).toBeUndefined()
    // Nothing was forked or created the second time round.
    expect(seam.started).toHaveLength(1)
    expect(client.createChat).toHaveBeenCalledTimes(1)
    expect(harness.repository.listChatBindings()).toHaveLength(1)
  })

  it('lets a different source session open its own group', async () => {
    harness = await ready()
    const seam = seamStub()
    const client = larkStub()
    let created = 0
    vi.mocked(client.createChat).mockImplementation(async () => {
      created += 1
      return `oc_created${String(created).padStart(22, '0')}`
    })
    const deps = { repository: harness.repository, client, seam: seam.seam }

    await createQaGroup(deps, { sessionId: SOURCE_SESSION })
    const other = await createQaGroup(deps, { sessionId: 'session-other' })

    expect(other.reused).toBeUndefined()
    expect(harness.repository.listChatBindings()).toHaveLength(2)
  })

  it('opens a new group once the previous Task is archived', async () => {
    harness = await ready()
    const seam = seamStub()
    const client = larkStub()
    let created = 0
    vi.mocked(client.createChat).mockImplementation(async () => {
      created += 1
      return `oc_created${String(created).padStart(22, '0')}`
    })
    const deps = { repository: harness.repository, client, seam: seam.seam }
    const first = await createQaGroup(deps, { sessionId: SOURCE_SESSION })

    // Archiving is the documented way to end a QA group, so it must also be
    // what frees the session to open another one.
    await harness.repository.archiveTask(first.taskId)
    const second = await createQaGroup(deps, { sessionId: SOURCE_SESSION })

    expect(second.reused).toBeUndefined()
    expect(second.chatId).not.toBe(first.chatId)
  })

  it('replaces a live Task whose binding was invalidated', async () => {
    harness = await ready()
    const seam = seamStub()
    const client = larkStub()
    let created = 0
    vi.mocked(client.createChat).mockImplementation(async () => {
      created += 1
      return `oc_created${String(created).padStart(22, '0')}`
    })
    const deps = { repository: harness.repository, client, seam: seam.seam }
    const first = await createQaGroup(deps, { sessionId: SOURCE_SESSION })
    await harness.repository.invalidateQaBinding(first.chatId, '源会话已不可用')

    const second = await createQaGroup(deps, { sessionId: SOURCE_SESSION })

    // Handing back a group nobody can be answered in would be worse than
    // building a working one.
    expect(second.reused).toBeUndefined()
    expect(second.chatId).not.toBe(first.chatId)
    expect(harness.repository.getTask(first.taskId)?.archivedAt).toBeDefined()
  })
})
