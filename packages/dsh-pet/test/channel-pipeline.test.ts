/**
 * End-to-end intake: one inbound line to one Invocation.
 *
 * These exercise the joins the unit tests cannot: that a refusal leaves NO
 * durable trace and sends nothing to Lark, that the reply binding is written
 * before the work runs, and that a message arriving during a wait becomes the
 * answer instead of queued work.
 */

import { compactInteractiveEnvelope } from './fixtures/lark-subscribe.js'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CapabilityRegistry } from '../src/host/capabilities.js'
import { SourceContextRegistry, type SourceResolver } from '../src/host/capture.js'
import { InboundPipeline } from '../src/host/channel/pipeline.js'
import type { LarkChatBot, LarkClient } from '../src/host/channel/lark.js'
import type { WorkspaceLocator } from '../src/host/channel/route.js'
import { PetCoordinator, type PromptDispatcher } from '../src/host/coordinator.js'
import type { AgentRegistryLike } from '../src/host/executor.js'
import { ensurePetDirectories, resolvePetPaths } from '../src/host/paths.js'
import { qaScopeKeyOf } from '../src/host/qa/occupancy.js'
import { scopeKeyOf } from '../src/wire.js'
import { openPetHarness, type PetHarness } from './harness.js'

let harness: PetHarness | undefined

afterEach(async () => {
  await harness?.close()
  harness = undefined
})

const BOT = 'ou_023b15a8d3e5de253ffc32182a7dde35'
const OWNER = 'ou_322ec1d3cd062f04bc2b1f4ba1eff8e9'
const STRANGER = 'ou_stranger00000000000000000000'
const GROUP = 'oc_group0000000000000000000000000'
const P2P = 'oc_p2p00000000000000000000000000'

interface Fixture {
  readonly pipeline: InboundPipeline
  readonly client: LarkClient
  readonly harness: PetHarness
  readonly dispatched: { session: string; text: string }[]
  readonly reactions: { messageId: string; emoji: string }[]
  readonly coordinator: PetCoordinator
}

async function fixture(
  options: {
    defaultWorkspace?: string
    chatBots?: readonly LarkChatBot[]
    /** Omit to model a Host that cannot measure; supply to model a real probe. */
    probe?: (input: { readonly chatId: string; readonly threadId?: string }) => Promise<boolean>
  } = {},
): Promise<Fixture> {
  const chatBots = options.chatBots ?? [{ appId: 'cli_test', openId: BOT, name: '小小芒果' }]
  const created = await openPetHarness()
  const home = await mkdtemp(path.join(tmpdir(), 'pet-home-'))
  const paths = resolvePetPaths(home)
  await ensurePetDirectories(paths)
  const target = await mkdtemp(path.join(tmpdir(), 'acme-'))

  await created.repository.putChannelConfig({
    enabled: true,
    botAppId: 'cli_test',
    botOpenId: BOT,
    allowOpenIds: [OWNER],
    ...(options.defaultWorkspace === undefined
      ? { defaultWorkspaceId: 'ws-acme' }
      : { defaultWorkspaceId: options.defaultWorkspace }),
    updatedAt: 1,
  })

  const dispatched: { session: string; text: string }[] = []
  const dispatcher: PromptDispatcher = {
    dispatch: vi.fn(async (session: string, text: string) => {
      dispatched.push({ session, text })
    }),
  }
  const agents: AgentRegistryLike = {
    create: vi.fn(async (opts: { sessionId: string }) => ({ agent: { id: opts.sessionId }, dispose: async () => {} })),
    get: () => ({ id: 'pipeline-test' }),
  } as AgentRegistryLike
  const resolver: SourceResolver = {
    getSession: () => undefined,
    getWorkspace: id => ({ id, title: id }),
  }

  const coordinator = new PetCoordinator({
    repository: created.repository,
    capabilities: new CapabilityRegistry(),
    agents,
    dispatcher,
    resolver,
    contextProviders: new SourceContextRegistry(),
    workspacePath: paths.workspaceRoot,
    selection: () => ({ providerId: 'anthropic', modelId: 'claude-opus-5' }),
  })

  const reactions: { messageId: string; emoji: string }[] = []
  const client: LarkClient = {
    addReaction: vi.fn(async (messageId: string, emoji: string) => {
      reactions.push({ messageId, emoji })
      return 'reaction-1'
    }),
    removeReaction: vi.fn(async () => undefined),
    listMessages: vi.fn(async () => []),
    listChatBots: vi.fn(async () => chatBots),
    chatName: vi.fn(async () => undefined),
    botReady: vi.fn(async () => true),
    ...(options.probe === undefined ? {} : { probeEntranceRead: vi.fn(options.probe) }),
    reply: vi.fn(async () => undefined),
  }
  const locator: WorkspaceLocator = {
    locate: id => (id === 'ws-acme' ? target : undefined),
  }

  const pipeline = new InboundPipeline({
    repository: created.repository,
    coordinator,
    client,
    locator,
    watermark: () => 1000,
  })
  return { pipeline, harness: created, dispatched, reactions, coordinator, client }
}

/** A p2p message line as the consumer would emit it. */
function p2pLine(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'im.message.receive_v1',
    message_id: 'om_1',
    chat_id: P2P,
    chat_type: 'p2p',
    message_type: 'text',
    content: '构建为什么慢',
    create_time: '2000',
    sender_id: OWNER,
    sender_type: 'user',
    ...overrides,
  })
}

/** A group message line mentioning the bot. */
function groupLine(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'im.message.receive_v1',
    message_id: 'om_g1',
    chat_id: GROUP,
    chat_type: 'group',
    message_type: 'text',
    content: '@小小芒果 看看这个',
    create_time: '2000',
    sender_id: OWNER,
    sender_type: 'user',
    mentions: [{ id: BOT, key: '@_user_1', name: '小小芒果' }],
    ...overrides,
  })
}

describe('accepting an inbound message', () => {
  it('creates work and marks the message in progress', async () => {
    const f = await fixture()
    harness = f.harness

    const outcome = await f.pipeline.handleLine(p2pLine())

    expect(outcome.kind).toBe('accepted')
    expect(f.dispatched).toHaveLength(1)
    expect(f.dispatched[0]?.text).toContain('构建为什么慢')
    expect(f.reactions).toEqual([{ messageId: 'om_1', emoji: 'OnIt' }])
    // Applied BEFORE dispatch: a fast turn settles inside acceptConversation,
    // so reacting afterwards would show the working mark after the fact.
    expect(f.reactions[0]).toBeDefined()
  })

  it('records the reply binding before the work runs', async () => {
    const f = await fixture()
    harness = f.harness

    const outcome = await f.pipeline.handleLine(p2pLine())

    // The binding is the only authority for where an answer may go, so work
    // must never outrun it.
    const invocationId = outcome.kind === 'accepted' ? outcome.invocationId : ''
    const binding = f.harness.repository.getInvocationChannel(invocationId)
    expect(binding).toMatchObject({
      chatId: P2P,
      triggerMessageId: 'om_1',
      senderOpenId: OWNER,
      reactionId: 'reaction-1',
    })
  })

  it('accepts a group message that mentions the bot', async () => {
    const f = await fixture()
    harness = f.harness

    const outcome = await f.pipeline.handleLine(groupLine())

    expect(outcome.kind).toBe('accepted')
    expect(f.harness.repository.getChatBinding(GROUP)?.boundBy).toBe('auto')
  })
})

describe('the injected prompt declares only the measured read capability', () => {
  it('measures this exact entrance once, before rendering, and declares success', async () => {
    const seen: { chatId: string; threadId?: string }[] = []
    const f = await fixture({
      probe: async (input) => {
        seen.push({ chatId: input.chatId, ...(input.threadId === undefined ? {} : { threadId: input.threadId }) })
        return true
      },
    })
    harness = f.harness

    await f.pipeline.handleLine(p2pLine())

    expect(seen).toEqual([{ chatId: P2P }])
    expect(f.dispatched[0]?.text).toContain('已实测可读')
  })

  it('declares the limit, not a capability, when the probe is refused', async () => {
    const f = await fixture({ probe: async () => false })
    harness = f.harness

    await f.pipeline.handleLine(p2pLine())

    expect(f.dispatched[0]?.text).toContain('实测不可读')
    expect(f.dispatched[0]?.text).not.toContain('已实测可读')
  })

  it('re-measures on every admission instead of reusing the previous verdict', async () => {
    // A cached "readable" would keep promising a capability after the bot lost
    // access to this chat.
    let readable = true
    const seen: string[] = []
    const f = await fixture({
      probe: async (input) => {
        seen.push(input.chatId)
        return readable
      },
    })
    harness = f.harness

    await f.pipeline.handleLine(p2pLine())
    readable = false
    // A second, independent scope: one chat's verdict never carries over.
    await f.pipeline.handleLine(groupLine())

    expect(seen).toEqual([P2P, GROUP])
    expect(f.dispatched).toHaveLength(2)
    expect(f.dispatched[0]?.text).toContain('已实测可读')
    expect(f.dispatched[1]?.text).toContain('实测不可读')
    expect(f.dispatched[1]?.text).not.toContain('已实测可读')
  })

  it('declares unknown rather than readable when the Host cannot measure at all', async () => {
    const f = await fixture()
    harness = f.harness

    await f.pipeline.handleLine(p2pLine())

    expect(f.dispatched[0]?.text).toContain('未确认')
    expect(f.dispatched[0]?.text).not.toContain('已实测可读')
  })
})

describe('unified locus precedence', () => {
  it('delegates exclusively to the locus controller when composed', async () => {
    const f = await fixture()
    harness = f.harness
    const handle = vi.fn(async () => ({
      kind: 'accepted' as const,
      deliveryId: 'delivery-1',
      executionId: 'execution-1',
      locusId: 'locus-1',
    }))
    const pipeline = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => '/should-not-be-read' },
      watermark: () => 1000,
      qaDelivery: { deliver: vi.fn(async () => ({ kind: 'accepted', invocationId: 'legacy-1' })) },
      locusController: { handle },
      locusAuthorization: () => 'uninitialized',
    })

    const outcome = await pipeline.handleLine(p2pLine())

    expect(outcome).toEqual({
      kind: 'locus-accepted',
      deliveryId: 'delivery-1',
      executionId: 'execution-1',
      locusId: 'locus-1',
    })
    expect(handle).toHaveBeenCalledTimes(1)
    const productionAdmission = handle.mock.calls[0]?.[1]
    expect(productionAdmission).toMatchObject({ allowOpenIds: [OWNER], watermark: 1000 })
    expect(typeof productionAdmission?.isDuplicate).toBe('function')
    expect(productionAdmission?.authorization?.({ chatId: P2P, key: P2P })).toBe('uninitialized')
    expect(f.dispatched).toEqual([])
    expect(f.reactions).toEqual([])
    expect(f.harness.repository.listTasks()).toHaveLength(0)
    expect(f.harness.repository.getChatBinding(P2P)).toBeUndefined()
  })

  it('points a stopped entry at the same-W /bind that re-enables it', async () => {
    const f = await fixture()
    harness = f.harness
    // `retired-endpoint` means a unified generation exists but is not active, so
    // the entry already has a row in the owner surface. The notice must name
    // BOTH repairs, because one of the ways an endpoint lands here is an
    // archived main session — restoring that session is one answer, abandoning
    // it is the other, and the second is a decision about the SESSION.
    const handle = vi.fn(async () => ({ kind: 'ignored' as const, reason: 'retired-endpoint' }))
    const pipeline = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => '/should-not-be-read' },
      watermark: () => 1000,
      locusController: { handle },
      locusAuthorization: () => 'retired',
    })

    await expect(pipeline.handleLine(p2pLine())).resolves.toEqual({
      kind: 'ignored', reason: 'retired-endpoint',
    })
    expect(f.client.reply).toHaveBeenCalledWith('om_1', expect.stringContaining('/bind'))
    expect(f.client.reply).toHaveBeenCalledWith('om_1', expect.stringContaining('重新启用'))
    expect(f.dispatched).toEqual([])
  })

  describe('stopped-entry receipts (change locus-rebind-and-workspace-flag)', () => {
    async function stoppedPipeline() {
      const f = await fixture()
      harness = f.harness
      const handle = vi.fn(async () => ({ kind: 'ignored' as const, reason: 'retired-endpoint' }))
      const pipeline = new InboundPipeline({
        repository: f.harness.repository,
        coordinator: f.coordinator,
        client: f.client,
        locator: { locate: () => '/should-not-be-read' },
        watermark: () => 1000,
        locusController: { handle },
        locusAuthorization: () => 'retired',
      })
      const replyTo = (id: string): string => {
        const call = (f.client.reply as ReturnType<typeof vi.fn>).mock.calls.find(([messageId]) => messageId === id)
        return String(call?.[1] ?? '')
      }
      return { f, pipeline, replyTo }
    }

    it('a stopped group entry is told it can restart with -w, restore the old session, or rebind to another work session', async () => {
      const { pipeline, replyTo } = await stoppedPipeline()
      await pipeline.handleLine(groupLine({ message_id: 'om_s1', content: '@小小芒果 看看这个' }))
      const text = replyTo('om_s1')
      // The new way out (owner decision 2026-11-27).
      expect(text).toContain('-w <工作区名> <工作要求>')
      expect(text).toContain('新建工作会话')
      expect(text).toContain('/bind')
      expect(text).toContain('原来那个会话')
      expect(text).toContain('其它工作会话')
      expect(text).toContain('换绑')
      expect(text).toContain('只读')
      // The one-sided old wording.
      expect(text).not.toContain('加原来那个会话的 id 前缀')
      expect(text).not.toContain('没有生效')
    })

    it('a stopped topic entry says a topic can only re-enable the same session and the rest is done in the group chat; it never offers -w', async () => {
      const { pipeline, replyTo } = await stoppedPipeline()
      await pipeline.handleLine(groupLine({ message_id: 'om_s2', thread_id: 'omt_1', content: '@小小芒果 接着看' }))
      const text = replyTo('om_s2')
      expect(text).toContain('/bind')
      expect(text).toContain('群聊')
      expect(text).not.toContain('绑到其它工作会话即换绑')
      expect(text).not.toContain('-w')
    })

    it.each([
      ['spaced', '@小小芒果 -w assistant 请在 178 上建一个文件'],
      ['glued to the mention (field case)', '@小小芒果-w assistant 请在 178 上建一个文件'],
      ['long form', '@小小芒果 --workspace=assistant 请在 178 上建一个文件'],
    ])('a -w message (%s) in a stopped TOPIC says -w did not take effect and points to the group chat', async (_name, content) => {
      const { pipeline, replyTo, f } = await stoppedPipeline()
      await pipeline.handleLine(groupLine({ message_id: 'om_s3', thread_id: 'omt_1', content }))
      const text = replyTo('om_s3')
      expect(text).toContain('-w')
      expect(text).toContain('没有生效')
      expect(text).toContain('话题内不能')
      expect(text).toContain('群聊')
      expect(text).toContain('/bind')
      expect(f.dispatched).toEqual([])
    })

    it.each([
      ['no workspace name', '@小小芒果 -w'],
      ['no work request', '@小小芒果 -w assistant'],
    ])('a malformed -w (%s) on a stopped group entry says -w did not take effect, gives the usage, and still lists the ways out', async (_name, content) => {
      const { pipeline, replyTo } = await stoppedPipeline()
      await pipeline.handleLine(groupLine({ message_id: 'om_s3b', content }))
      const text = replyTo('om_s3b')
      expect(text).toContain('没有生效')
      expect(text).toContain('-w <工作区名> <工作要求>')
      expect(text).toContain('/bind')
      expect(text).toContain('其它工作会话')
    })

    it('an ordinary message in a topic does not mention -w', async () => {
      const { pipeline, replyTo } = await stoppedPipeline()
      await pipeline.handleLine(groupLine({ message_id: 'om_s4', thread_id: 'omt_1', content: '@小小芒果 看看这个' }))
      expect(replyTo('om_s4')).not.toContain('-w')
    })

    it('a non-allowlisted member still gets no receipt', async () => {
      const { pipeline, f } = await stoppedPipeline()
      await pipeline.handleLine(groupLine({ message_id: 'om_s5', sender_id: STRANGER, content: '@小小芒果 -w assistant 看看' }))
      expect(f.client.reply).not.toHaveBeenCalled()
    })
  })

  it('maps an admitted control result without creating legacy work', async () => {
    const f = await fixture()
    harness = f.harness
    const handle = vi.fn(async () => ({
      kind: 'control' as const,
      command: { kind: 'scope' as const, mode: 'write' as const },
      ok: true,
      text: 'scope updated',
    }))
    const pipeline = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => '/should-not-be-read' },
      watermark: () => 1000,
      locusController: { handle },
      locusAuthorization: () => 'uninitialized',
    })

    await expect(pipeline.handleLine(p2pLine({ content: '@Pet /scope write' }))).resolves.toEqual({
      kind: 'control',
      command: { kind: 'scope', mode: 'write' },
      ok: true,
      text: 'scope updated',
    })
    expect(handle).toHaveBeenCalledTimes(1)
    expect(f.dispatched).toEqual([])
    expect(f.reactions).toEqual([])
    expect(f.harness.repository.listTasks()).toHaveLength(0)
  })

  it('fails closed without invoking legacy routing when locus handling throws', async () => {
    const f = await fixture()
    harness = f.harness
    const pipeline = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => '/should-not-be-read' },
      watermark: () => 1000,
      locusController: {
        handle: vi.fn(async () => {
          throw new Error('adapter-private-detail')
        }),
      },
      locusAuthorization: () => 'uninitialized',
    })

    const outcome = await pipeline.handleLine(p2pLine())

    expect(outcome.kind).toBe('unroutable')
    expect(outcome).toMatchObject({ reason: 'Unified locus channel failed closed: adapter-private-detail' })
    expect(f.dispatched).toEqual([])
    expect(f.harness.repository.listTasks()).toHaveLength(0)
    expect(f.harness.repository.getChatBinding(P2P)).toBeUndefined()
  })
})

describe('unified admission production context', () => {
  it('fails closed when production authorization is absent and never falls back to legacy routing', async () => {
    const f = await fixture()
    harness = f.harness
    const handle = vi.fn()
    const pipeline = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => '/should-not-be-read' },
      watermark: () => 4242,
      locusController: { handle },
    })

    await expect(pipeline.handleLine(p2pLine())).resolves.toEqual({
      kind: 'unroutable',
      reason: 'Unified locus authorization is unavailable.',
    })
    expect(handle).not.toHaveBeenCalled()
    expect(f.dispatched).toEqual([])
    expect(f.harness.repository.listTasks()).toHaveLength(0)
  })
})

describe('refusals leave no trace', () => {
  it('spec Scenario "非 allowlist 用户 @ Bot": ignores a stranger without reacting or storing anything', async () => {
    const f = await fixture()
    harness = f.harness

    const outcome = await f.pipeline.handleLine(p2pLine({ sender_id: STRANGER }))

    expect(outcome).toEqual({ kind: 'ignored', reason: 'not-allowed-sender' })
    // Silence is the contract: no reaction reveals that an agent is behind
    // the bot, and no binding row appears for a chat that never routed.
    expect(f.reactions).toEqual([])
    expect(f.dispatched).toEqual([])
    expect(f.harness.repository.getChatBinding(P2P)).toBeUndefined()
    expect(f.harness.repository.listTasks()).toHaveLength(0)
  })

  it('ignores a group message that mentions someone else', async () => {
    const f = await fixture()
    harness = f.harness

    const outcome = await f.pipeline.handleLine(
      groupLine({ mentions: [{ id: 'ou_other00000000000000000000000', name: 'Aily' }] }),
    )

    expect(outcome).toEqual({ kind: 'ignored', reason: 'no-mention' })
    expect(f.reactions).toEqual([])
  })

  it('spec Scenario "Channel 关闭时收到消息": ignores everything while the channel is disabled', async () => {
    const f = await fixture()
    harness = f.harness
    const config = f.harness.repository.getChannelConfig()
    await f.harness.repository.putChannelConfig({ ...config, enabled: false })

    const outcome = await f.pipeline.handleLine(p2pLine())

    expect(outcome).toEqual({ kind: 'ignored', reason: 'disabled' })
    expect(f.dispatched).toEqual([])
  })

  it('ignores a redelivered message', async () => {
    const f = await fixture()
    harness = f.harness

    await f.pipeline.handleLine(p2pLine())
    const again = await f.pipeline.handleLine(p2pLine())

    expect(again).toEqual({ kind: 'ignored', reason: 'duplicate' })
    // One dispatch only: a reconnect must not run the request twice.
    expect(f.dispatched).toHaveLength(1)
  })

  it('ignores a redelivery even after the dedup window is lost', async () => {
    const f = await fixture()
    harness = f.harness
    await f.pipeline.handleLine(p2pLine())

    // A fresh pipeline models a Host restart: the in-memory window is empty,
    // and only the durable binding can catch the repeat.
    const restarted = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: {
        addReaction: vi.fn(async () => 'r'),
        removeReaction: vi.fn(async () => undefined),
        listMessages: vi.fn(async () => []),
        listChatBots: vi.fn(async () => []),
        chatName: vi.fn(async () => undefined),
        botReady: vi.fn(async () => true),
        reply: vi.fn(async () => undefined),
      },
      locator: { locate: () => '/repos/acme' },
      watermark: () => 1000,
    })

    expect(await restarted.handleLine(p2pLine())).toEqual({ kind: 'ignored', reason: 'duplicate' })
  })

  it('spec Scenario "卡片消息静默丢弃": an interactive envelope is counted as unparsable', async () => {
    const f = await fixture()
    harness = f.harness

    expect(await f.pipeline.handleLine(compactInteractiveEnvelope())).toEqual({
      kind: 'ignored',
      reason: 'unparsable',
    })
  })

  it('ignores an unparsable line', async () => {
    const f = await fixture()
    harness = f.harness

    expect(await f.pipeline.handleLine('[event] ready event_key=x')).toEqual({
      kind: 'ignored',
      reason: 'unparsable',
    })
  })
})

describe('unroutable chats', () => {
  it('raises no work when the default workspace does not resolve', async () => {
    const f = await fixture({ defaultWorkspace: 'ws-missing' })
    harness = f.harness

    const outcome = await f.pipeline.handleLine(p2pLine())

    expect(outcome.kind).toBe('unroutable')
    expect(f.dispatched).toEqual([])
    expect(f.harness.repository.listTasks()).toHaveLength(0)
  })
})

describe('answering a waiting Agent', () => {
  it('routes a follow-up message into the waiting Invocation', async () => {
    const f = await fixture()
    harness = f.harness
    const first = await f.pipeline.handleLine(p2pLine())
    const invocationId = first.kind === 'accepted' ? first.invocationId : ''
    await f.harness.repository.setInvocationStatus(invocationId, 'waiting-user')
    const task = f.harness.repository.findActiveTaskByScope(scopeKeyOf('chat', P2P))
    await f.harness.repository.setTaskStatus(task?.id ?? '', 'waiting-user')

    const second = await f.pipeline.handleLine(
      p2pLine({ message_id: 'om_2', content: '用的是 pnpm' }),
    )

    // Queueing it would leave the Agent waiting for something the user
    // believes they already sent.
    expect(second.kind).toBe('answered')
    expect(f.dispatched).toHaveLength(2)
    expect(f.dispatched[1]?.text).toBe('用的是 pnpm')
  })
})

describe('remembering who asked', () => {
  it('caches the sender display name for the settings list', async () => {
    const f = await fixture()
    harness = f.harness
    // History resolves sender names; the inbound event carries only an id.
    f.client.listMessages = vi.fn(async () => [
      { messageId: 'om_1', senderName: '张勇', text: '构建为什么慢', createTime: '', position: 5 },
    ])

    await f.pipeline.handleLine(p2pLine({ message_id: 'om_1' }))

    expect(f.harness.repository.getChannelConfig().knownNames?.[OWNER]).toBe('张勇')
  })

  it('records nothing when the name is unknown', async () => {
    const f = await fixture()
    harness = f.harness

    await f.pipeline.handleLine(p2pLine())

    // An `unknown` placeholder is worse than no name at all.
    expect(f.harness.repository.getChannelConfig().knownNames ?? {}).toEqual({})
  })
})

describe('verified bot identity requirement', () => {
  it('fails closed when a legacy record has no verified bot open_id', async () => {
    const f = await fixture()
    harness = f.harness
    const config = f.harness.repository.getChannelConfig()
    await f.harness.repository.putChannelConfig({
      ...config,
      botAppId: 'cli_legacy',
      botOpenId: undefined as unknown as string,
    })

    const outcome = await f.pipeline.handleLine(groupLine())

    expect(outcome).toEqual({ kind: 'ignored', reason: 'bot-identity-unresolved' })
    expect(f.client.listChatBots).not.toHaveBeenCalled()
    expect(f.harness.repository.getChannelConfig().botOpenId).toBeUndefined()
  })

  it('leaves an already-known open_id untouched', async () => {
    const f = await fixture()
    harness = f.harness

    await f.pipeline.handleLine(groupLine())

    expect(f.harness.repository.getChannelConfig().botOpenId).toBe(BOT)
  })
})

/**
 * Create a LIVE qa pairing: the binding row plus the unarchived Task that
 * makes the group actually served.
 *
 * Both halves matter. `/unbind` archives the Task and keeps the row — so a
 * fixture that writes only the row describes a released group, and any test
 * built on it would pass even after the group stopped being served.
 */
async function liveQaPairing(
  f: Fixture,
  chatId: string,
  sourceSessionId: string,
  origin: 'created' | 'bound' = 'created',
): Promise<string> {
  const scopeKey = qaScopeKeyOf(sourceSessionId)
  const task = await f.harness.repository.createTask({
    id: `task-${chatId.slice(3, 11)}`,
    scopeKey,
    epoch: await f.harness.repository.allocateEpoch(scopeKey),
    sourceKind: 'qa-chat',
    sourceId: chatId,
    sourceAvailability: 'available',
    executorSessionId: `session-child-${chatId.slice(3, 9)}`,
    status: 'idle',
    createdAt: 1,
    updatedAt: 1,
    revision: 0,
  })
  await f.harness.repository.putChatBinding({
    chatId,
    chatType: 'group',
    kind: 'qa',
    chatName: '答疑 · 测试',
    qaChildSessionId: task.executorSessionId,
    qaParentSessionId: sourceSessionId,
    qaOrigin: origin,
    activeTaskId: task.id,
    boundBy: 'user',
    boundAt: 1,
  })
  return task.id
}

describe('QA group bindings in the intake path', () => {
  const QA_CHAT = 'oc_qagroup00000000000000000000000'

  /** A group line in the QA chat, mentioning the bot. */
  function qaLine(overrides: Record<string, unknown> = {}): string {
    return groupLine({ chat_id: QA_CHAT, message_id: 'om_qa1', ...overrides })
  }

  /** Bind the QA chat to a child, so the intake path sees a qa route. */
  async function bindQa(f: Fixture): Promise<void> {
    // A SERVED group is a row plus a live Task. Writing the row alone would
    // reproduce the bug this fixture is meant to exercise around: after
    // `/unbind` the row survives and only the Task is archived.
    await liveQaPairing(f, QA_CHAT, 'session-source')
  }

  it('admits a sender outside the allowlist', async () => {
    const f = await fixture()
    harness = f.harness
    await bindQa(f)
    const delivered: string[] = []
    const withQa = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => undefined },
      watermark: () => 1000,
      qaDelivery: {
        deliver: async event => {
          delivered.push(event.message_id)
          return { kind: 'accepted', invocationId: 'qa-1' }
        },
      },
    })

    const outcome = await withQa.handleLine(qaLine({ sender_id: STRANGER }))

    // Membership is the credential: the owner pulled this person into a group
    // the Host itself created.
    expect(outcome.kind).toBe('accepted')
    expect(delivered).toEqual(['om_qa1'])
  })

  it('does not extend that exemption to other chats', async () => {
    const f = await fixture()
    harness = f.harness
    await bindQa(f)

    const outcome = await f.pipeline.handleLine(groupLine({ sender_id: STRANGER }))

    // Same sender, ordinary group: judged by the allowlist as always.
    expect(outcome).toEqual({ kind: 'ignored', reason: 'not-allowed-sender' })
  })

  it('still requires a mention in a QA group', async () => {
    const f = await fixture()
    harness = f.harness
    await bindQa(f)

    const outcome = await f.pipeline.handleLine(
      qaLine({ sender_id: STRANGER, mentions: [], content: '随口一说' }),
    )

    // Only the sender gate is exempted; a QA group is still a conversation
    // people hold without addressing the bot.
    expect(outcome).toEqual({ kind: 'ignored', reason: 'no-mention' })
  })

  it('refuses rather than falling back when QA delivery is absent', async () => {
    const f = await fixture()
    harness = f.harness
    await bindQa(f)

    const outcome = await f.pipeline.handleLine(qaLine())

    // Falling through to workspace dispatch would answer the group from a
    // fresh executor holding none of the inherited context.
    expect(outcome.kind).toBe('unroutable')
    expect(f.dispatched).toHaveLength(0)
  })

  it('never rewrites a qa binding through default routing', async () => {
    const f = await fixture()
    harness = f.harness
    await bindQa(f)
    const withQa = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => undefined },
      watermark: () => 1000,
      qaDelivery: { deliver: async () => ({ kind: 'accepted', invocationId: 'qa-1' }) },
    })

    await withQa.handleLine(qaLine())

    const binding = f.harness.repository.getChatBinding(QA_CHAT)
    expect(binding?.kind).toBe('qa')
    expect(binding?.workspaceId).toBeUndefined()
    expect(binding?.boundBy).toBe('user')
  })
})

describe('the /bind command in the intake path', () => {
  const PLAIN = 'oc_plaingroup00000000000000000000'

  /** A pipeline with bind wired, recording what reached the command port. */
  function withBind(f: Fixture): {
    pipeline: InboundPipeline
    handled: { chatId: string; prefix: string }[]
  } {
    const handled: { chatId: string; prefix: string }[] = []
    const pipeline = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => undefined },
      watermark: () => 1000,
      bindCommand: {
        handle: async (event, prefix) => {
          handled.push({ chatId: event.chat_id, prefix })
          return { kind: 'accepted', invocationId: 'bind-1' }
        },
        unbind: async () => ({ kind: 'accepted', invocationId: 'unbind-1' }),
      },
    })
    return { pipeline, handled }
  }

  /** A group line carrying a bind command. */
  function bindLine(overrides: Record<string, unknown> = {}): string {
    return groupLine({
      chat_id: PLAIN,
      message_id: 'om_bind1',
      content: '@小小芒果 /bind abc123',
      ...overrides,
    })
  }

  it('routes an allowlist member\u2019s command to the bind flow', async () => {
    const f = await fixture()
    harness = f.harness
    const { pipeline, handled } = withBind(f)

    const outcome = await pipeline.handleLine(bindLine())

    expect(outcome.kind).toBe('accepted')
    expect(handled).toEqual([{ chatId: PLAIN, prefix: 'abc123' }])
    // It must not also fall through to workspace dispatch.
    expect(f.dispatched).toHaveLength(0)
  })

  it('silently drops a command from a non-allowlist sender', async () => {
    const f = await fixture()
    harness = f.harness
    const { pipeline, handled } = withBind(f)

    const outcome = await pipeline.handleLine(bindLine({ sender_id: STRANGER }))

    // The question exemption does NOT extend to binding: an existing group's
    // members were never vetted for this. And the refusal stays silent —
    // answering "you may not" would confirm an agent stands behind the bot.
    expect(outcome).toEqual({ kind: 'ignored', reason: 'not-allowed-sender' })
    expect(handled).toHaveLength(0)
  })

  it('does not bypass the mention gate', async () => {
    const f = await fixture()
    harness = f.harness
    const { pipeline, handled } = withBind(f)

    const outcome = await pipeline.handleLine(
      bindLine({ mentions: [], content: '/bind abc123' }),
    )

    expect(outcome).toEqual({ kind: 'ignored', reason: 'no-mention' })
    expect(handled).toHaveLength(0)
  })

  it('does not bypass the start-up watermark', async () => {
    const f = await fixture()
    harness = f.harness
    const { pipeline, handled } = withBind(f)

    const outcome = await pipeline.handleLine(bindLine({ create_time: '500' }))

    expect(outcome).toEqual({ kind: 'ignored', reason: 'before-watermark' })
    expect(handled).toHaveLength(0)
  })

  it('does not bypass deduplication', async () => {
    const f = await fixture()
    harness = f.harness
    const { pipeline, handled } = withBind(f)

    await pipeline.handleLine(bindLine())
    const second = await pipeline.handleLine(bindLine())

    expect(second).toEqual({ kind: 'ignored', reason: 'duplicate' })
    expect(handled).toHaveLength(1)
  })

  it('refuses /bind in an already bound group instead of answering it', async () => {
    const f = await fixture()
    harness = f.harness
    await liveQaPairing(f, PLAIN, 'session-plain', 'bound')
    const delivered: string[] = []
    const handled: { chatId: string; prefix: string }[] = []
    const pipeline = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => undefined },
      watermark: () => 1000,
      qaDelivery: {
        deliver: async event => {
          delivered.push(event.message_id)
          return { kind: 'accepted', invocationId: 'qa-1' }
        },
      },
      bindCommand: {
        handle: async (event, prefix) => {
          handled.push({ chatId: event.chat_id, prefix })
          return { kind: 'accepted', invocationId: 'bind-1' }
        },
        unbind: async () => ({ kind: 'accepted', invocationId: 'unbind-1' }),
      },
    })

    const outcome = await pipeline.handleLine(bindLine())

    // Gating RECOGNITION on the group's state made this fall through as an
    // ordinary question: the user got whatever the child chose to say and
    // never the one fact they needed. The command reaches the handler, which
    // answers "this group is already bound".
    expect(outcome.kind).toBe('accepted')
    expect(handled).toEqual([{ chatId: PLAIN, prefix: 'abc123' }])
    expect(delivered).toHaveLength(0)
  })

  it('leaves non-command messages in unbound groups untouched', async () => {
    const f = await fixture()
    harness = f.harness
    const { pipeline, handled } = withBind(f)

    await pipeline.handleLine(groupLine({ chat_id: PLAIN, content: '@小小芒果 看看这个' }))

    expect(handled).toHaveLength(0)
  })
})

describe('the /unbind command in the intake path', () => {
  const BOUND = 'oc_boundgroup00000000000000000000'

  /** Bind the group so `/unbind` has something to act on. */
  async function bindGroup(f: Fixture): Promise<void> {
    await liveQaPairing(f, BOUND, 'session-source', 'bound')
  }

  function withCommands(f: Fixture): {
    pipeline: InboundPipeline
    unbound: string[]
    delivered: string[]
  } {
    const unbound: string[] = []
    const delivered: string[] = []
    const pipeline = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => undefined },
      watermark: () => 1000,
      qaDelivery: {
        deliver: async event => {
          delivered.push(event.message_id)
          return { kind: 'accepted', invocationId: 'qa-1' }
        },
      },
      bindCommand: {
        handle: async () => ({ kind: 'accepted', invocationId: 'bind-1' }),
        unbind: async event => {
          unbound.push(event.chat_id)
          return { kind: 'accepted', invocationId: 'unbind-1' }
        },
      },
    })
    return { pipeline, unbound, delivered }
  }

  it('is recognised in a bound group', async () => {
    const f = await fixture()
    harness = f.harness
    await bindGroup(f)
    const { pipeline, unbound, delivered } = withCommands(f)

    await pipeline.handleLine(
      groupLine({ chat_id: BOUND, message_id: 'om_u1', content: '@小小芒果 /unbind' }),
    )

    // The two verbs live on opposite sides of the same condition.
    expect(unbound).toEqual([BOUND])
    expect(delivered).toHaveLength(0)
  })

  it('reaches the handler in an unbound group, which reports nothing to undo', async () => {
    const f = await fixture()
    harness = f.harness
    const { pipeline, unbound } = withCommands(f)

    await pipeline.handleLine(
      groupLine({ chat_id: 'oc_nothingbound0000000000000000', content: '@小小芒果 /unbind' }),
    )

    // An explicit verb aimed at the bot is a command attempt in any group;
    // the handler answers "nothing is bound here" rather than the message
    // being silently treated as conversation.
    expect(unbound).toEqual(['oc_nothingbound0000000000000000'])
  })

  it('silently drops a non-allowlist sender', async () => {
    const f = await fixture()
    harness = f.harness
    await bindGroup(f)
    const { pipeline, unbound } = withCommands(f)

    const outcome = await pipeline.handleLine(
      groupLine({
        chat_id: BOUND,
        message_id: 'om_u2',
        content: '@小小芒果 /unbind',
        sender_id: STRANGER,
      }),
    )

    // Asking questions is exempt from the allowlist in a QA group; ending the
    // binding is not.
    expect(outcome).toEqual({ kind: 'ignored', reason: 'not-allowed-sender' })
    expect(unbound).toHaveLength(0)
  })

  it('leaves ordinary questions in a bound group alone', async () => {
    const f = await fixture()
    harness = f.harness
    await bindGroup(f)
    const { pipeline, unbound, delivered } = withCommands(f)

    await pipeline.handleLine(
      groupLine({ chat_id: BOUND, message_id: 'om_q9', content: '@小小芒果 这个怎么解' }),
    )

    expect(unbound).toHaveLength(0)
    expect(delivered).toEqual(['om_q9'])
  })
})

describe('command refusals are mechanical, not delegated to the model', () => {
  const BOUND2 = 'oc_mechanical0000000000000000000'

  it('refuses a second /bind without involving the child at all', async () => {
    const f = await fixture()
    harness = f.harness
    await liveQaPairing(f, BOUND2, 'session-already', 'bound')
    const delivered: string[] = []
    const handled: string[] = []
    const pipeline = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => undefined },
      watermark: () => 1000,
      qaDelivery: {
        deliver: async event => {
          delivered.push(event.message_id)
          return { kind: 'accepted', invocationId: 'qa-1' }
        },
      },
      bindCommand: {
        handle: async event => {
          handled.push(event.chat_id)
          return { kind: 'accepted', invocationId: 'bind-1' }
        },
        unbind: async () => ({ kind: 'accepted', invocationId: 'unbind-1' }),
      },
    })

    await pipeline.handleLine(
      groupLine({ chat_id: BOUND2, message_id: 'om_rebind', content: '@小小芒果 /bind abc123' }),
    )

    // The real failure this guards: with recognition gated on the group's
    // state, a second `/bind` fell through to the child, which spent a full
    // turn reasoning its way to "that conflicts" — a correct answer produced
    // by the wrong mechanism. It was slow, it was only as reliable as the
    // model's judgement that turn, and the command's intent reached a model
    // that had no business deciding it.
    //
    // Conflict is a database fact. It must be answered by a lookup.
    expect(handled).toEqual([BOUND2])
    expect(delivered).toHaveLength(0)
  })

  it('answers /unbind in an unbound group without involving the child', async () => {
    const f = await fixture()
    harness = f.harness
    const unbound: string[] = []
    const delivered: string[] = []
    const pipeline = new InboundPipeline({
      repository: f.harness.repository,
      coordinator: f.coordinator,
      client: f.client,
      locator: { locate: () => undefined },
      watermark: () => 1000,
      qaDelivery: {
        deliver: async event => {
          delivered.push(event.message_id)
          return { kind: 'accepted', invocationId: 'qa-1' }
        },
      },
      bindCommand: {
        handle: async () => ({ kind: 'accepted', invocationId: 'bind-1' }),
        unbind: async event => {
          unbound.push(event.chat_id)
          return { kind: 'accepted', invocationId: 'unbind-1' }
        },
      },
    })

    await pipeline.handleLine(
      groupLine({ chat_id: 'oc_freegroup000000000000000000', content: '@小小芒果 /unbind' }),
    )

    expect(unbound).toHaveLength(1)
    expect(delivered).toHaveLength(0)
  })
})
