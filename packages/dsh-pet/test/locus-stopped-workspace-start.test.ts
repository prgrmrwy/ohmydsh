/**
 * Change `locus-rebind-and-workspace-flag`, owner decision 2026-11-27: an
 * allowlisted `@bot -w <workspace> <body>` on a STOPPED group body starts the
 * entry again in that workspace (a new work session W, or the old W when the
 * workspace is its own), and `<body>` is the first delivery after the change.
 *
 * End to end over the REAL channel controller, resolution, provisioning
 * controller and v20 repository sharing one durable store, the composition
 * `index.ts` wires. Only the Host session/space/queue seams are faked.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { LocusChannelController } from '../src/host/channel/locus-controller.js'
import { LOCUS_MAIN_PRESET } from '../src/host/locus/aggregate.js'
import { createDurableLocusAuthorizationResolver } from '../src/host/locus/admission.js'
import { LocusController } from '../src/host/locus/controller.js'
import { LocusRepositoryV20 } from '../src/host/locus/persistence-v20.js'
import { createLocusResolution } from '../src/host/locus/resolution.js'
import { openPetHarness, type PetHarness } from './harness.js'
import { enableAtomicTransactions } from './support/three-tier.js'

const CHAT_ID = 'oc-stopped-w'
const OLD_WORK = 'session-owner-main'
const OLD_WORKSPACE = 'workspace-owner'
const NEW_WORKSPACE = 'ws-assistant'
const WORKSPACES: Readonly<Record<string, string>> = { owner: OLD_WORKSPACE, assistant: NEW_WORKSPACE }
const BODY = '请在 178 上建一个文件 locus-accept-test.txt'

function inbound(messageId: string, text: string, extra: { threadId?: string; senderId?: string } = {}) {
  return {
    type: 'im.message.receive_v1' as const,
    message_id: messageId,
    chat_id: CHAT_ID,
    chat_type: 'group' as const,
    ...(extra.threadId === undefined ? {} : { thread_id: extra.threadId }),
    message_type: 'text',
    content: text,
    create_time: '2000',
    sender_id: extra.senderId ?? 'ou-owner',
    sender_type: 'user',
    mentions: [{ id: 'ou-bot', name: 'Pet' }],
  }
}

const hosts: Awaited<ReturnType<typeof compose>>[] = []
afterEach(async () => { for (const host of hosts.splice(0)) await host.close() })

async function compose() {
  const harness: PetHarness = await openPetHarness()
  enableAtomicTransactions(harness)
  const durable = new LocusRepositoryV20(harness.domain as never, { now: () => 0 })
  const sessions = new Map<string, { id: string; workspaceId: string; title: string; agentPreset?: string }>([
    [OLD_WORK, { id: OLD_WORK, workspaceId: OLD_WORKSPACE, title: 'Owner main', agentPreset: 'standard' }],
  ])
  const archived = new Set<string>()
  const createdWorks: { id: string; workspaceId: string }[] = []
  const createdMains: string[] = []
  const controls: { text: string }[] = []
  const queued: { childSessionId: string; prompt: string }[] = []
  const state = { failSpace: false }
  let sequence = 0
  let clock = 100
  const now = () => ++clock

  const provisioning = new LocusController({
    repository: durable,
    dsh: {
      resolveSession: async id => {
        const session = sessions.get(id)
        return session === undefined ? undefined : { ...session, state: archived.has(id) ? 'archived' as const : 'active' as const }
      },
      resolveDefaultWorkspace: async () => ({ id: 'workspace-auto' }),
      resolveWorkspaceById: async id => (Object.values(WORKSPACES).includes(id) ? { id } : undefined),
      createMainSession: async ({ workspaceId, chatId }) => {
        const session = { id: `session-auto-${++sequence}`, workspaceId, title: `auto:${chatId}` }
        sessions.set(session.id, session)
        createdWorks.push({ id: session.id, workspaceId })
        return session
      },
      createLocusMainSession: async ({ workspaceId }) => {
        const main = { id: `locus-main-${++sequence}`, workspaceId, title: 'Locus', agentPreset: LOCUS_MAIN_PRESET }
        sessions.set(main.id, main)
        createdMains.push(main.id)
        return main
      },
      releaseSession: async () => {},
    },
    lark: { createGroup: async () => { throw new Error('unused') }, sendControlMessage: async () => {} },
    releaseSpace: async () => {},
    establishSpace: async input => {
      if (state.failSpace) throw new Error('injected space failure')
      return { ok: true, spaceId: `space-${input.locusMainSessionId}` }
    },
    id: () => `id-${++sequence}`,
    now,
  })

  const controller = new LocusChannelController({
    locus: createLocusResolution({
      store: durable,
      mains: { find: id => durable.findMain(id) },
      verifyMain: id => !archived.has(id) && sessions.get(id)?.agentPreset === LOCUS_MAIN_PRESET,
      isSessionArchived: id => archived.has(id),
      provisioning: {
        ensureForDelivery: async ({ endpoint, workspaceId, fromStopped }) => {
          const ensured = await provisioning.ensureEntry({
            ...endpoint,
            ...(workspaceId === undefined ? {} : { workspaceId }),
            ...(fromStopped === true ? { fromStopped: true as const } : {}),
          })
          const record = ensured.locus
          if (record.state !== 'not-created') throw new Error(`Provisioning must not create a child: ${record.state}`)
          const group = ensured.group ?? durable.getRow({ chatId: endpoint.chatId })
          if (group === undefined || !('locusMainSessionId' in group)) throw new Error('no group row')
          return {
            locusId: record.locusId, endpoint: record.endpoint, sessionId: record.sessionId, state: 'not-created' as const,
            accessMode: record.accessMode, revision: record.revision, locusMainSessionId: group.locusMainSessionId,
            workSessionId: durable.findMain(group.locusMainSessionId)!.workSessionId, workspaceId: group.workspaceId,
          }
        },
      },
    }) as never,
    resolveWorkspaceByTitle: async (name: string) => {
      const id = WORKSPACES[name]
      return id === undefined ? { ok: false as const, reason: 'not-found' as const } : { ok: true as const, workspace: { id } }
    },
    deliveries: {
      findByMessageId: id => durable.findDeliveryByMessageId(id),
      getById: id => durable.getDelivery(id),
      accept: input => durable.acceptDelivery(input),
      bindQueued: async ({ correlation, ...rest }: { correlation: object }) => { const r = await durable.bindQueued({ ...correlation, ...rest } as never); return r.changed ? r.record : undefined },
      bindTurn: async ({ correlation, ...rest }: { correlation: object }) => { const r = await durable.bindTurn({ ...correlation, ...rest } as never); return r.changed ? r.record : undefined },
      fail: input => durable.failBeforeDispatch({ ...input, failedAt: now() }),
      failBeforeDispatch: input => durable.failBeforeDispatch({ ...input, failedAt: now() }),
    } as never,
    deliveryDispatch: {
      claimCurrent: async ({ correlation, ...rest }) => { const r = await durable.claimCurrentDelivery({ ...correlation, ...rest }); return r.changed ? r.record : undefined },
      currentFinished: () => {},
      dispatchNext: async () => {},
      scheduleCurrent: () => {},
    },
    child: {
      ensureChild: locus => ({ parentSessionId: locus.locusMainSessionId, childSessionId: locus.sessionId }),
      queueChild: async input => {
        if (!await input.fenceBeforeQueue()) return { accepted: false as const, reason: 'stale-delivery' }
        if (input.locus.state === 'not-created') {
          await durable.publishFirstDelivery({
            locusId: input.locus.locusId, sessionId: input.locus.sessionId, revision: input.locus.revision,
            deliveryId: input.deliveryId, executionId: input.executionId, now: now(),
          })
          await durable.commitFirstDelivery({ executionId: input.executionId, now: now() })
        }
        queued.push({ childSessionId: input.child.childSessionId, prompt: input.content.filter(block => block.type === 'text').map(block => block.text).join('\n') })
        return { accepted: true as const, executionId: input.executionId, inboxMessageId: `inbox-${input.executionId}` }
      },
    },
    inspectResidentPolicy: () => ({ resident: false }),
    turns: { perTurnCorrelation: true, subscribe: () => () => {} },
    admissionContext: {
      botOpenId: 'ou-bot', allowOpenIds: ['ou-owner'], watermark: 1000,
      isDuplicate: () => false,
      authorization: createDurableLocusAuthorizationResolver(durable, id => archived.has(id)),
    },
    docHasEntries: chatId => durable.listRows().some(row => row.endpoint.chatId === chatId),
    receipts: {
      markAccepted: () => {},
      markSettled: () => {},
      sendControl: (_target, text) => { controls.push({ text }) },
    },
    log: () => {},
    now,
  })

  const host = {
    harness, durable, provisioning, controller, queued, controls, archived, createdWorks, createdMains, state,
    group: () => durable.getRow({ chatId: CHAT_ID }) as { state: string; locusMainSessionId: string; workspaceId: string; reboundFrom?: string; accessMode: string; sessionId: string; locusId: string },
    workOf: () => durable.findMain(host.group().locusMainSessionId)!.workSessionId,
    /** The owner's `/bind`-created, then `/unbind`-stopped group body under the old W. */
    async stoppedGroup() {
      const initial = await provisioning.ensureGroup({ chatId: CHAT_ID, parentSessionId: OLD_WORK })
      await durable.stopRow({ expectedLocusId: initial.locus.locusId, expectedRevision: initial.locus.revision }, now())
      return initial
    },
    close: async () => { controller.dispose(); await harness.close() },
  }
  hosts.push(host)
  return host
}

describe('-w on a stopped group body, end to end', () => {
  it.each([
    ['spaced', `@Pet -w assistant ${BODY}`],
    ['glued to the mention (field case)', `@Pet-w assistant ${BODY}`],
    ['long form', `@Pet --workspace=assistant ${BODY}`],
  ])('starts the entry in the selected workspace on a NEW work session, and delivers the body (%s)', async (_name, content) => {
    const host = await compose()
    const initial = await host.stoppedGroup()
    const result = await host.controller.handle(inbound('om-w-1', content))

    expect(result).toMatchObject({ kind: 'accepted' })
    expect(host.createdWorks).toHaveLength(1)
    expect(host.createdWorks[0]!.workspaceId).toBe(NEW_WORKSPACE)
    const group = host.group()
    expect(host.workOf()).toBe(host.createdWorks[0]!.id)
    expect(group).toMatchObject({ workspaceId: NEW_WORKSPACE, reboundFrom: OLD_WORK, accessMode: 'read-only', locusId: initial.locus.locusId })
    expect(group.state).toBe('active')
    expect(group.sessionId).not.toBe(initial.locus.sessionId)
    // The body arrives as the first delivery, without the selection.
    expect(host.queued).toHaveLength(1)
    expect(host.queued[0]!.prompt).toContain(BODY)
    expect(host.queued[0]!.prompt).not.toContain('-w assistant')
    expect(host.queued[0]!.prompt).not.toContain('--workspace')
    // The old W and its M are untouched; only the chat moved.
    expect(host.durable.findMain(initial.group.locusMainSessionId)!.status).toBe('active')
  })

  it('restores the OLD W when -w names its own workspace (no new W), and still delivers the body', async () => {
    const host = await compose()
    const initial = await host.stoppedGroup()
    expect(await host.controller.handle(inbound('om-w-2', `@Pet -w owner ${BODY}`))).toMatchObject({ kind: 'accepted' })

    expect(host.createdWorks).toEqual([])
    expect(host.createdMains).toHaveLength(1)
    expect(host.workOf()).toBe(OLD_WORK)
    expect(host.group()).toMatchObject({ state: 'active', accessMode: 'read-only', locusMainSessionId: initial.group.locusMainSessionId })
    expect(host.group().reboundFrom).toBeUndefined()
    expect(host.queued).toHaveLength(1)
    expect(host.queued[0]!.prompt).toContain(BODY)
  })

  it('an unknown workspace name is refused with the reason; the entry stays stopped and nothing is created', async () => {
    const host = await compose()
    await host.stoppedGroup()
    const result = await host.controller.handle(inbound('om-w-3', `@Pet -w nowhere ${BODY}`))
    expect(result).toMatchObject({ kind: 'refused' })
    expect(host.controls.map(c => c.text).join('\n')).toContain('找不到名为 nowhere 的可用工作区')
    expect(host.group().state).toBe('stopped')
    expect(host.createdWorks).toEqual([])
    expect(host.queued).toEqual([])
  })

  it('a topic message with -w is refused (stopped topic row, or a new topic under the stopped group): nothing is created', async () => {
    const host = await compose()
    const initial = await host.provisioning.ensureGroup({ chatId: CHAT_ID, parentSessionId: OLD_WORK })
    const topic = await host.provisioning.ensureTopic({ chatId: CHAT_ID, threadId: 'omt_stopped' })
    await host.durable.stopRow({ expectedLocusId: topic.locus.locusId, expectedRevision: topic.locus.revision }, 500)
    const group = host.durable.getRow({ chatId: CHAT_ID })!
    await host.durable.stopRow({ expectedLocusId: group.locusId, expectedRevision: group.revision }, 501)
    const before = host.durable.listRows()

    for (const [index, threadId] of ['omt_stopped', 'omt_new'].entries()) {
      const result = await host.controller.handle(inbound(`om-w-4-${index}`, `@Pet -w assistant ${BODY}`, { threadId }))
      expect(result).toMatchObject({ kind: 'ignored', reason: 'retired-endpoint' })
    }
    expect(host.durable.listRows()).toEqual(before)
    expect(host.group().locusId).toBe(initial.locus.locusId)
    expect(host.group().state).toBe('stopped')
    expect(host.createdWorks).toEqual([])
    expect(host.queued).toEqual([])
  })

  it('a member outside the allowlist cannot restart a stopped entry', async () => {
    const host = await compose()
    await host.stoppedGroup()
    const result = await host.controller.handle(inbound('om-w-5', `@Pet -w assistant ${BODY}`, { senderId: 'ou-stranger' }))
    expect(result).toMatchObject({ kind: 'ignored', reason: 'control-not-allowed' })
    expect(host.group().state).toBe('stopped')
    expect(host.createdWorks).toEqual([])
  })

  it('a plain @ on a stopped entry is still refused (only -w restarts)', async () => {
    const host = await compose()
    await host.stoppedGroup()
    expect(await host.controller.handle(inbound('om-w-6', `@Pet ${BODY}`))).toMatchObject({ kind: 'ignored', reason: 'retired-endpoint' })
    expect(host.group().state).toBe('stopped')
    expect(host.createdWorks).toEqual([])
  })

  it('a failure while the new M is being built leaves the entry stopped and serving nothing; sending the same -w again converges', async () => {
    const host = await compose()
    await host.stoppedGroup()
    host.state.failSpace = true
    const failed = await host.controller.handle(inbound('om-w-7', `@Pet -w assistant ${BODY}`))
    expect(failed).not.toMatchObject({ kind: 'accepted' })
    expect(host.group().state).toBe('stopped')
    expect(host.workOf()).toBe(OLD_WORK)
    expect(host.queued).toEqual([])
    expect(host.controls.map(c => c.text).join('\n')).toContain('入口仍处于已停止')

    host.state.failSpace = false
    expect(await host.controller.handle(inbound('om-w-8', `@Pet -w assistant ${BODY}`))).toMatchObject({ kind: 'accepted' })
    expect(host.group().state).toBe('active')
    expect(host.workOf()).not.toBe(OLD_WORK)
    expect(host.queued).toHaveLength(1)
    expect(host.queued[0]!.prompt).toContain(BODY)
  })
})
