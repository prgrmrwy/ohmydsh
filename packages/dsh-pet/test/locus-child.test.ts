import { SessionId } from '@deepseek-ai/dsh-session'
import { MessageId } from '@deepseek-ai/dsh-llm'
import { LOCUS_CHILD_PRESET } from '../src/host/locus/preset.js'
import { describe, expect, it, vi } from 'vitest'
import {
  adaptLocusInboxPort,
  createLocusChildAdapter,
  LOCUS_CHILD_PROVIDER,
  LOCUS_BASE_TOOL_FILTER,
  LOCUS_SAFE_TOOL_FILTER,
  probeLocusChildPorts,
  resolveLocusParent,
  type LocusChildIdentity,
  type LocusChildSettlementPort,
  type LocusLiveParent,
  type LocusParentPort,
  type LocusSubagentPort,
} from '../src/host/locus/child.js'


const PARENT_ID = 'session-parent'
const CHILD_ID = 'session-child'

function parent(id = PARENT_ID): LocusLiveParent {
  return { id }
}

function parentPort(options: {
  resident?: LocusLiveParent
  resumed?: LocusLiveParent
  resumeThrows?: boolean
  archived?: readonly string[]
  archivedThrows?: boolean
} = {}): LocusParentPort {
  return {
    get: vi.fn(() => options.resident),
    resume: vi.fn(async () => {
      if (options.resumeThrows === true) throw new Error('not resumable')
      return options.resumed === undefined ? undefined : { agent: options.resumed }
    }),
    isArchived: vi.fn((id: string) => {
      if (options.archivedThrows === true) throw new Error('registry unavailable')
      return (options.archived ?? []).includes(id)
    }),
  }
}

function subagentPort(
  start: LocusSubagentPort['startActivation'] = async spec => ({
    childId: spec.childId ?? SessionId(CHILD_ID),
    messageId: MessageId('message-1'),
    result: Promise.resolve({ output: [], stopReason: 'completed' }),
    dispose: async () => undefined,
  }),
  options: {
    /**
     * Whether `getProvider(LOCUS_CHILD_PROVIDER)` proves independence, exactly
     * as the real `spawn` provider does (`inheritsParentContext: false`).
     * Defaults to proven: most fixtures exercise ordinary creation, and this
     * mirrors the production runtime rather than a pinned-runtime gap.
     */
    readonly independentContextProven?: boolean
  } = {},
): LocusSubagentPort {
  const proven = options.independentContextProven ?? true
  return {
    startActivation: vi.fn(start),
    getProvider: vi.fn((name: string) =>
      proven && name === LOCUS_CHILD_PROVIDER
        ? { inheritsParentContext: false, capabilities: { agentPreset: true } }
        : undefined),
  }
}

function inboxPort(
  queue: (
    parent: LocusLiveParent,
    childId: string,
    prompt: { type: 'text'; text: string }[],
    source: { kind: 'user' },
    signal: AbortSignal,
  ) => Promise<ReturnType<typeof MessageId>> = async () => MessageId('message-1'),
) {
  return { queuePrompt: vi.fn(queue) }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

async function flushLifecycle(): Promise<void> {
  await new Promise<void>(resolve => setImmediate(resolve))
}

describe('generic locus child adapter', () => {
  it('resolves a resident parent and preserves the exact live object', async () => {
    const live = parent()
    const result = await resolveLocusParent(parentPort({ resident: live }), PARENT_ID)

    expect(result).toEqual({ ok: true, parent: live })
    expect(result.ok && result.parent).toBe(live)
  })

  it('resumes a non-resident parent and rejects a wrong resumed identity', async () => {
    const live = parent()
    const port = parentPort({ resumed: live })
    const result = await resolveLocusParent(port, PARENT_ID)

    expect(result).toEqual({ ok: true, parent: live })
    expect(port.resume).toHaveBeenCalledWith({ resumeSessionId: PARENT_ID })

    const wrong = await resolveLocusParent(parentPort({ resumed: parent('session-other') }), PARENT_ID)
    expect(wrong).toEqual({ ok: false, reason: 'parent-unavailable' })
  })

  /**
   * Archiving is an owner action and the runtime does not enforce it: `get`
   * hands back a still-resident agent, and `resume` happily resurrects one that
   * is not resident. Resolving an archived parent would therefore silently undo
   * the owner's decision and keep the endpoint serving.
   */
  it('refuses an archived parent without touching the live registry', async () => {
    const live = parent()
    // Resident AND resumable: the only reason to refuse is the archive fact.
    const port = parentPort({ resident: live, resumed: live, archived: [PARENT_ID] })

    await expect(resolveLocusParent(port, PARENT_ID)).resolves.toEqual({
      ok: false,
      reason: 'parent-archived',
    })
    expect(port.get).not.toHaveBeenCalled()
    expect(port.resume).not.toHaveBeenCalled()
  })

  it('resolves the same parent once it is no longer archived', async () => {
    const live = parent()
    await expect(resolveLocusParent(parentPort({ resident: live, archived: [] }), PARENT_ID))
      .resolves.toEqual({ ok: true, parent: live })
  })

  it('treats an unreadable archive probe as "not archived" rather than a refusal', async () => {
    const live = parent()
    await expect(resolveLocusParent(
      parentPort({ resident: live, archivedThrows: true }),
      PARENT_ID,
    )).resolves.toEqual({ ok: true, parent: live })
  })

  it('fails closed when parent resume throws or returns no agent', async () => {
    await expect(resolveLocusParent(parentPort({ resumeThrows: true }), PARENT_ID)).resolves.toEqual({
      ok: false,
      reason: 'parent-unavailable',
    })
    await expect(resolveLocusParent(parentPort(), PARENT_ID)).resolves.toEqual({
      ok: false,
      reason: 'parent-unavailable',
    })
    await expect(resolveLocusParent(parentPort(), '')).resolves.toEqual({
      ok: false,
      reason: 'invalid-parent-id',
    })
  })

  it('creates one child with startActivation and exposes only its active identity', async () => {
    const live = parent()
    const start = subagentPort()
    const inbox = inboxPort()
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: live }),
      subagent: start,
      inbox,
    })

    const created = await adapter.createChild({ childId: CHILD_ID,
      parentSessionId: PARENT_ID,
      label: '项目话题 child',
      prompt: [{ type: 'text', text: 'initialize locus' }],
    })

    expect(created).toEqual({
      ok: true,
      created: true,
      messageId: 'message-1',
      identity: { parentSessionId: PARENT_ID, childSessionId: CHILD_ID },
    })
    expect(start.startActivation).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: LOCUS_CHILD_PROVIDER,
        label: '项目话题 child',
        prompt: [{ type: 'text', text: 'initialize locus' }],
        parent: live,
        agentPreset: LOCUS_CHILD_PRESET,
        delivery: 'parent',
      }),
    )
    expect(adapter.activeChild).toEqual({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })
    expect(adapter.activeChild).not.toHaveProperty('parent')

    const repeated = await adapter.createChild({ childId: CHILD_ID,
      parentSessionId: PARENT_ID,
      label: 'ignored label',
      prompt: [{ type: 'text', text: 'ignored prompt' }],
    })
    expect(repeated).toEqual({
      ok: true,
      created: false,
      identity: { parentSessionId: PARENT_ID, childSessionId: CHILD_ID },
    })
    expect(start.startActivation).toHaveBeenCalledTimes(1)
  })


  it('attaches a handler to the activation result so a capture failure is reported, not unhandled', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    try {
      const failure = new Error('result capture failed')
      const log = vi.fn()
      const start = subagentPort(async spec => ({
        childId: spec.childId ?? SessionId(CHILD_ID),
        messageId: MessageId('message-1'),
        result: Promise.reject(failure),
        dispose: async () => undefined,
      }))
      const adapter = createLocusChildAdapter({
        parent: parentPort({ resident: parent() }),
        subagent: start,
        inbox: inboxPort(),
        log,
      })
      await expect(adapter.createChild({
        childId: CHILD_ID,
        parentSessionId: PARENT_ID,
        label: 'child',
        prompt: [{ type: 'text', text: 'seed' }],
      })).resolves.toMatchObject({ ok: true, created: true })
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(unhandled).toEqual([])
      expect(log).toHaveBeenCalledWith(expect.stringContaining('result capture failed'))
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('refuses to create with the default provider when its independence is unproven (D2 fail closed)', async () => {
    // Three ways a runtime can fail to prove it: no lookup method at all, the
    // lookup returning nothing, and a provider object that positively claims
    // inheritance. None may silently produce a child.
    const variants: LocusSubagentPort[] = [
      subagentPort(undefined, { independentContextProven: false }),
      { ...subagentPort(), getProvider: undefined },
      { ...subagentPort(), getProvider: () => ({ inheritsParentContext: true, capabilities: { agentPreset: true } }) },
      // Independent context but no independent preset selection: the child
      // would run on its parent's composition, so the ceiling is unproven.
      { ...subagentPort(), getProvider: () => ({ inheritsParentContext: false, capabilities: { agentPreset: false } }) },
      { ...subagentPort(), getProvider: () => ({ inheritsParentContext: false }) },
      { ...subagentPort(), getProvider: () => { throw new Error('registry unavailable') } },
    ]
    for (const start of variants) {
      const startSpy = vi.spyOn(start, 'startActivation')
      const adapter = createLocusChildAdapter({
        parent: parentPort({ resident: parent() }),
        subagent: start,
        inbox: inboxPort(),
      })
      await expect(adapter.createChild({ childId: CHILD_ID,
        parentSessionId: PARENT_ID,
        label: 'child',
        prompt: [{ type: 'text', text: 'seed' }],
      })).resolves.toEqual({ ok: false, reason: 'independent-context-unproven' })
      expect(startSpy).not.toHaveBeenCalled()
      expect(adapter.activeChild).toBeUndefined()


    }
  })




  it('keeps the safe compatibility filter narrow and the durable base free of delegation', () => {
    expect(LOCUS_SAFE_TOOL_FILTER).toEqual({
      allow: ['read', 'read_image', 'glob', 'grep', 'web_search'],
    })
    expect(LOCUS_BASE_TOOL_FILTER).toEqual({
      allow: ['read', 'read_image', 'glob', 'grep', 'web_search', 'bash', 'skill'],
    })
    for (const denied of [
      'pwsh', 'write', 'edit', 'job_output', 'job_kill', 'create_goal', 'update_goal',
      'exit_plan_mode', 'ask_user_question', 'todo_write', 'subagent', 'subagent_fork',
      'send_message', 'list_agents', 'workflow', 'ralph', 'run_code', 'web_fetch',
    ]) {
      expect(LOCUS_BASE_TOOL_FILTER.allow).not.toContain(denied)
    }
    // ToolRuntime restrictions filter inherited globals only. Pet's own tools
    // register in the child scope after the filter and must not be named here.
    expect(LOCUS_BASE_TOOL_FILTER.allow).not.toContain('pet_locus_finish')
    expect(LOCUS_BASE_TOOL_FILTER.allow).not.toContain('pet_locus_wait')
  })

  it('never re-verifies independence for an explicitly named provider (D1: explicit choice stands)', async () => {
    // The caller named `fork` on purpose (compatibility/tests); the D2 guard
    // exists to stop a SILENT default fallback, not to second-guess an
    // explicit choice — even one the default-provider check would refuse.
    const start = subagentPort(undefined, { independentContextProven: false })
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: start,
      inbox: inboxPort(),
    })
    await expect(adapter.createChild({ childId: CHILD_ID,
      parentSessionId: PARENT_ID,
      label: 'child',
      prompt: [{ type: 'text', text: 'seed' }],
      provider: 'fork',
    })).resolves.toMatchObject({ ok: true, created: true })
    expect(start.startActivation).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'fork' }),
    )
  })

  it('rejects a second parent while an active child exists', async () => {
    const start = subagentPort()
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: start,
      inbox: inboxPort(),
    })
    await adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'one', prompt: [{ type: 'text', text: 'one' }] })

    const result = await adapter.createChild({ childId: CHILD_ID,
      parentSessionId: 'session-other',
      label: 'two',
      prompt: [{ type: 'text', text: 'two' }],
    })
    expect(result).toEqual({ ok: false, reason: 'active-child-conflict' })
    expect(start.startActivation).toHaveBeenCalledTimes(1)
  })

  it('shares one in-flight create and fences adopt until create publishes', async () => {
    const gate = deferred<Awaited<ReturnType<LocusSubagentPort['startActivation']>>>()
    const start = subagentPort(async () => gate.promise)
    const proof = { findChild: vi.fn(async () => ({ parentSessionId: PARENT_ID, childSessionId: 'persisted-child' })) }
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: start,
      inbox: inboxPort(),
      proof,
    })

    const first = adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    const second = adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    const adoption = adapter.adoptChild({ parentSessionId: PARENT_ID, childSessionId: 'persisted-child' })
    await flushLifecycle()
    expect(start.startActivation).toHaveBeenCalledTimes(1)
    gate.resolve({ childId: SessionId(CHILD_ID), messageId: MessageId('message-1'), result: Promise.resolve({ output: [], stopReason: 'completed' }), dispose: async () => undefined })
    await expect(first).resolves.toEqual({
      ok: true,
      created: true,
      messageId: 'message-1',
      identity: { parentSessionId: PARENT_ID, childSessionId: CHILD_ID },
    })
    // Preserve the existing same in-flight request semantics: both callers
    // observe the original create result, while only one host child is made.
    await expect(second).resolves.toEqual({
      ok: true,
      created: true,
      messageId: 'message-1',
      identity: { parentSessionId: PARENT_ID, childSessionId: CHILD_ID },
    })
    await expect(adoption).resolves.toEqual({ ok: false, reason: 'active-child-conflict' })
    expect(proof.findChild).not.toHaveBeenCalled()
  })

  it('does not publish a child when disposed while creation is in flight', async () => {
    const gate = deferred<Awaited<ReturnType<LocusSubagentPort['startActivation']>>>()
    const release = vi.fn(async () => undefined)
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(async () => gate.promise),
      inbox: inboxPort(),
      compensation: { release },
    })

    const pending = adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    await flushLifecycle()
    adapter.dispose()
    gate.resolve({ childId: SessionId(CHILD_ID), messageId: MessageId('message-1'), result: Promise.resolve({ output: [], stopReason: 'completed' }), dispose: async () => undefined })

    await expect(pending).resolves.toEqual({ ok: false, reason: 'adapter-disposed' })
    expect(adapter.activeChild).toBeUndefined()
    expect(release).toHaveBeenCalledWith(
      expect.objectContaining({ parent: parent(), childId: CHILD_ID }),
    )
  })

  it('does not report a queued prompt after its signal aborts', async () => {
    const gate = deferred<string>()
    const controller = new AbortController()
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(async () => gate.promise),
    })
    const created = await adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    if (!created.ok) throw new Error('expected child')

    const pending = adapter.queuePrompt({ text: 'request', identity: created.identity, signal: controller.signal })
    await flushLifecycle()
    controller.abort()
    gate.resolve('message-late')

    await expect(pending).resolves.toEqual({ ok: false, reason: 'aborted' })
  })

  it('requires direct-child proof before adopting a persisted child', async () => {
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(),
    })
    await expect(adapter.adoptChild({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })).resolves.toEqual({
      ok: false,
      reason: 'child-proof-unavailable',
    })

    const adopted = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(),
      proof: {
        findChild: vi.fn(async (parentSessionId, childSessionId) => ({ parentSessionId, childSessionId })),
      },
    })
    await expect(adopted.adoptChild({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })).resolves.toEqual({
      ok: true,
      adopted: true,
      identity: { parentSessionId: PARENT_ID, childSessionId: CHILD_ID },
    })
    expect(adopted.activeChild).toEqual({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })
  })



  it('rejects a proof that belongs to another parent or cannot find the child', async () => {
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(),
      proof: { findChild: vi.fn(async () => undefined) },
    })
    await expect(adapter.adoptChild({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })).resolves.toEqual({
      ok: false,
      reason: 'child-not-found',
    })

    const mismatch = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(),
      proof: {
        findChild: vi.fn(async () => ({ parentSessionId: 'other-parent', childSessionId: CHILD_ID })),
      },
    })
    await expect(mismatch.adoptChild({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })).resolves.toEqual({
      ok: false,
      reason: 'child-parent-mismatch',
    })
  })

  it('rejects create while compensation is queued for the active child', async () => {
    const releaseGate = deferred<void>()
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(),
      compensation: { release: vi.fn(async () => releaseGate.promise) },
    })
    const created = await adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    if (!created.ok) throw new Error('expected child')

    const releasing = adapter.compensateChild({ identity: created.identity })
    await flushLifecycle()
    await expect(
      adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'replacement', prompt: [{ type: 'text', text: 'replacement' }] }),
    ).resolves.toEqual({ ok: false, reason: 'active-child-conflict' })

    releaseGate.resolve()
    await expect(releasing).resolves.toEqual({ ok: true, identity: created.identity })
  })

  it('rejects create while adoption is proving a persisted child', async () => {
    const proofGate = deferred<LocusChildIdentity | undefined>()
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(),
      proof: { findChild: vi.fn(async () => proofGate.promise) },
    })
    const adopting = adapter.adoptChild({ parentSessionId: PARENT_ID, childSessionId: 'persisted-child' })
    await flushLifecycle()

    await expect(
      adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'new-child', prompt: [{ type: 'text', text: 'new-child' }] }),
    ).resolves.toEqual({ ok: false, reason: 'active-child-conflict' })

    proofGate.resolve({ parentSessionId: PARENT_ID, childSessionId: 'persisted-child' })
    await expect(adopting).resolves.toEqual({
      ok: true,
      adopted: true,
      identity: { parentSessionId: PARENT_ID, childSessionId: 'persisted-child' },
    })
  })

  it('allows a failed create to retry immediately after the failure settles', async () => {
    let attempts = 0
    const start = subagentPort(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('transient host failure')
      return { childId: SessionId(CHILD_ID), messageId: MessageId('message-1') }
    })
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: start,
      inbox: inboxPort(),
    })

    await expect(adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })).resolves.toEqual({
      ok: false,
      reason: 'child-create-failed',
      detail: 'transient host failure',
    })
    await expect(adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })).resolves.toEqual({
      ok: true,
      created: true,
      messageId: 'message-1',
      identity: { parentSessionId: PARENT_ID, childSessionId: CHILD_ID },
    })
    expect(start.startActivation).toHaveBeenCalledTimes(2)
  })

  it('falls back to subscribe when onChildSettled is malformed', async () => {
    let emit: ((event: { id: string }) => void) | undefined
    const subscribe = vi.fn((callback: (event: { id: string }) => void) => {
      emit = callback
      return () => undefined
    })
    const settlement = {
      onChildSettled: 'not-a-function',
      subscribe,
    } as unknown as LocusChildSettlementPort
    const listener = vi.fn()
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(),
      settlement,
    })
    adapter.onActivationSettled(listener)
    await adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    emit?.({ id: CHILD_ID })

    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({
      identity: { parentSessionId: PARENT_ID, childSessionId: CHILD_ID },
    })
  })

  it('queues a host-authored prompt through the active child inbox', async () => {
    const live = parent()
    const inbox = inboxPort()
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: live }),
      subagent: subagentPort(),
      inbox,
    })
    const created = await adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    if (!created.ok) throw new Error('expected child')

    const queued = await adapter.queuePrompt({ text: 'current request', identity: created.identity })
    expect(queued).toEqual({
      ok: true,
      messageId: 'message-1',
      identity: created.identity,
    })
    expect(inbox.queuePrompt).toHaveBeenCalledWith(
      live,
      CHILD_ID,
      [{ type: 'text', text: 'current request' }],
      { kind: 'user' },
      expect.any(AbortSignal),
    )
  })

  it('rejects stale queue identity and queue failures without changing active identity', async () => {
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(async () => {
        throw new Error('inbox unavailable')
      }),
    })
    await adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })

    const stale: LocusChildIdentity = {
      parentSessionId: PARENT_ID,
      childSessionId: 'session-old-child',
    }
    expect(await adapter.queuePrompt({ text: 'request', identity: stale })).toEqual({
      ok: false,
      reason: 'child-identity-mismatch',
    })
    expect(await adapter.queuePrompt({ text: 'request' })).toEqual({
      ok: false,
      reason: 'inbox-failed',
    })
    expect(adapter.activeChild).toEqual({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })
  })

  it('reports a fixed text-only route without claiming typed image delivery succeeded', async () => {
    const error = Object.assign(new Error('MODEL_DOES_NOT_SUPPORT_IMAGES'), {
      code: 'MODEL_DOES_NOT_SUPPORT_IMAGES',
    })
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(async () => { throw error }),
    })
    const created = await adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    if (!created.ok) throw new Error('expected child')

    await expect(adapter.queuePrompt({
      content: [{
        type: 'image',
        attachment: {
          attachmentId: 'attachment-text-route' as never,
          mediaType: 'image/png',
          bytes: 8,
          width: 1,
          height: 1,
        },
      }],
      identity: created.identity,
    })).resolves.toEqual({ ok: false, reason: 'image-route-unsupported' })
  })

  it('uses injected compensation and only clears identity after release succeeds', async () => {
    const release = vi.fn(async () => undefined)
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(),
      compensation: { release },
    })
    const created = await adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    if (!created.ok) throw new Error('expected child')

    expect(await adapter.compensateChild({ identity: created.identity, reason: 'publish failed' })).toEqual({
      ok: true,
      identity: created.identity,
    })
    expect(release).toHaveBeenCalledWith(
      expect.objectContaining({
        parent: parent(),
        childId: CHILD_ID,
        reason: 'publish failed',
        signal: expect.any(AbortSignal),
      }),
    )
    expect(adapter.activeChild).toBeUndefined()
  })

  it('keeps identity when compensation is absent or fails', async () => {
    const withoutPort = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(),
    })
    await withoutPort.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    expect(await withoutPort.compensateChild()).toEqual({
      ok: false,
      reason: 'compensation-unavailable',
    })
    expect(withoutPort.activeChild).toEqual({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })

    const failedRelease = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(),
      compensation: { release: vi.fn(async () => { throw new Error('no release') }) },
    })
    await failedRelease.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    expect(await failedRelease.compensateChild()).toEqual({
      ok: false,
      reason: 'compensation-failed',
    })
    expect(failedRelease.activeChild).toEqual({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })
  })

  it('observes activation settlement only for the active child, not every delivery', async () => {
    let emit: ((event: { id: string; stopReason?: string }) => void) | undefined
    const listener = vi.fn()
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parent() }),
      subagent: subagentPort(),
      inbox: inboxPort(),
      settlement: {
        onChildSettled: callback => {
          emit = callback
          return () => undefined
        },
      },
    })
    adapter.onActivationSettled(listener)
    await adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })

    emit?.({ id: 'some-other-child', stopReason: 'completed' })
    expect(listener).not.toHaveBeenCalled()
    expect(adapter.activeChild).toEqual({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })

    emit?.({ id: CHILD_ID, stopReason: 'completed' })
    expect(listener).toHaveBeenCalledWith({
      identity: { parentSessionId: PARENT_ID, childSessionId: CHILD_ID },
      stopReason: 'completed',
    })
    // `subagent/end` ends an activation epoch, not the durable continuable
    // child.  The identity remains available for a later cold-resumed turn.
    expect(adapter.activeChild).toEqual({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })
    expect(await adapter.queuePrompt({ text: 'after activation end' })).toEqual({
      ok: true,
      messageId: 'message-1',
      identity: { parentSessionId: PARENT_ID, childSessionId: CHILD_ID },
    })
    // A lifecycle event does not synthesize or settle a delivery record.
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('does not notify the parent and disposal only removes lifecycle observation', async () => {
    let emit: ((event: { id: string }) => void) | undefined
    const parentAgent = parent()
    const onParent = vi.fn()
    const adapter = createLocusChildAdapter({
      parent: parentPort({ resident: parentAgent }),
      subagent: subagentPort(),
      inbox: inboxPort(),
      settlement: {
        subscribe: callback => {
          emit = callback as (event: { id: string }) => void
          return () => undefined
        },
      },
    })
    await adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child', prompt: [{ type: 'text', text: 'seed' }] })
    adapter.dispose()
    emit?.({ id: CHILD_ID })

    expect(onParent).not.toHaveBeenCalled()
    expect(adapter.activeChild).toEqual({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })
    expect(await adapter.queuePrompt({ text: 'after dispose' })).toEqual({
      ok: false,
      reason: 'adapter-disposed',
    })
  })
})

describe('the measured symbol-keyed inbox adapter', () => {
  it('probes required host seams without making them hard dependencies', () => {
    expect(probeLocusChildPorts({ get: () => undefined })).toEqual({
      available: false,
      diagnostic: 'parent-service-unavailable',
    })
  })

  it('requires both the official prompt API and lineage evidence', () => {
    expect(adaptLocusInboxPort({})).toBeUndefined()
    expect(adaptLocusInboxPort({ prompt: vi.fn() })).toBeUndefined()
    expect(adaptLocusInboxPort({ prompt: vi.fn(), rootOf: vi.fn(), listDescendants: vi.fn() })).toBeDefined()
  })

  it('takes verified image bytes through official prompt admission and rechecks the delivery fence', async () => {
    const liveParent = { id: PARENT_ID, session: { id: PARENT_ID, header: { id: PARENT_ID } } } as LocusLiveParent
    const attachment = { attachmentId: 'test-image', mediaType: 'image/png' } as never
    const readImage = vi.fn(async () => ({ ref: attachment, data: Uint8Array.of(1, 2, 3) }))
    const prompt = vi.fn(async () => ({ messageId: 'queue-receipt' }))
    const services: Record<string, unknown> = {
      agents: { get: (id: string) => id === PARENT_ID ? liveParent : undefined },
      attachments: { readImage },
      sessionPersistence: { stat: async () => ({ header: { id: CHILD_ID, origin: 'subagent', parentSession: PARENT_ID } }) },
    }
    const inbox = adaptLocusInboxPort({
      prompt, rootOf: () => liveParent,
      listDescendants: async () => [{ id: CHILD_ID, parentId: PARENT_ID, depth: 1, kind: 'child', mode: 'continuable' }],
    }, { get: name => services[name] })!
    const signal = new AbortController().signal
    const parts = [{ type: 'text', text: 'question' }, { type: 'image', attachment }] as const
    await expect(inbox.queuePrompt(liveParent, CHILD_ID, parts, { kind: 'user' }, signal, () => false)).rejects.toThrow('binding changed')
    expect(prompt).not.toHaveBeenCalled()
    await expect(inbox.queuePrompt(liveParent, CHILD_ID, parts, { kind: 'user' }, signal, () => true)).resolves.toBe('queue-receipt')
    expect(readImage).toHaveBeenCalledWith(attachment, signal)
    expect(prompt).toHaveBeenCalledExactlyOnceWith({
      childSessionId: CHILD_ID, delivery: 'queue', requestId: expect.any(String),
      content: [{ type: 'text', text: 'question' }, { type: 'image', mediaType: 'image/png', data: 'AQID' }],
    }, signal)
  })
})

describe('probed host child seams', () => {
  function hostCtx(overrides: {
    readonly sessionController?: unknown
    readonly children?: readonly unknown[]
    readonly origin?: string
    readonly insertionFailure?: 'conflict' | 'image-refusal'
    readonly independentContextProven?: boolean
  } = {}) {
    const main = { id: PARENT_ID, session: { id: PARENT_ID, header: { id: PARENT_ID } } }
    const header = { id: CHILD_ID, parentSession: PARENT_ID, origin: overrides.origin ?? 'subagent' }
    const child = { id: CHILD_ID, session: { id: CHILD_ID, header } }
    const handlers = new Map<string, (value: unknown) => void>()
    let live = false
    const services: Record<string, unknown> = {
      agents: { get: (id: string) => id === PARENT_ID ? main : id === CHILD_ID && live ? child : undefined, resume: async () => undefined },
      sessionPersistence: { stat: async () => ({ header }) },
      subagents: {
        startActivation: async () => {
          live = true
          handlers.get('subagent/start')?.({ id: CHILD_ID, parentSessionId: PARENT_ID, local: true, provider: 'spawn' })
          if (overrides.insertionFailure === 'conflict') {
            handlers.get('agent/inbox/inserted')?.({ agent: child, message: { id: 'unexpected', source: { kind: 'user' } } })
          }
          handlers.get('agent/inbox/inserted')?.({ agent: child, message: { id: 'message-1', source: { kind: 'agent-message', form: 'relay', senderSessionId: PARENT_ID } } })
          if (overrides.insertionFailure) live = false
          if (overrides.insertionFailure === 'image-refusal') {
            throw Object.assign(new Error('late refusal'), { code: 'MODEL_DOES_NOT_SUPPORT_IMAGES' })
          }
          return { childId: SessionId(CHILD_ID), messageId: MessageId('message-1'), result: Promise.resolve({ output: [], stopReason: 'completed' }), dispose: async () => undefined }
        },
        listDescendants: async () => overrides.children ?? [],
        getProvider: (name: string) =>
          overrides.independentContextProven === true && name === LOCUS_CHILD_PROVIDER
            ? { inheritsParentContext: false, capabilities: { agentPreset: true } }
            : undefined,
        rootOf: () => main,
        prompt: async () => ({ messageId: 'message-1' }),
      },
      ...(overrides.sessionController === undefined
        ? {}
        : { sessionController: overrides.sessionController }),
    }
    return { get: (name: string) => services[name], on: (name: string, callback: (value: unknown) => void) => {
      handlers.set(name, callback)
      return () => { handlers.delete(name) }
    } }
  }



  it.each(['conflict', 'image-refusal'] as const)('blocks retry after an unclaimed insertion (%s)', async insertionFailure => {
    const ctx = hostCtx({ insertionFailure, independentContextProven: true })
    const start = vi.spyOn(ctx.get('subagents') as { startActivation(): Promise<unknown> }, 'startActivation')
    const probe = probeLocusChildPorts(ctx)
    if (!probe.available) throw new Error(probe.diagnostic)
    const adapter = createLocusChildAdapter(probe.ports)
    const result = await adapter.createChild({ childId: CHILD_ID, parentSessionId: PARENT_ID, label: 'child',
      prompt: [{ type: 'text', text: 'question' }, { type: 'image', attachment: {
        attachmentId: 'image' as never, mediaType: 'image/png', bytes: 8, width: 1, height: 1,
      } }],
    })
    expect(result).toMatchObject({ ok: false, reason: 'child-create-failed' })
    expect(start).toHaveBeenCalledTimes(1)
    adapter.dispose()
  })

  it('resumes the main session through the session controller, not a bare resume', async () => {
    const resolveAgent = vi.fn(() => ({ agent: parent() }))
    const probe = probeLocusChildPorts(hostCtx({ sessionController: { resolveAgent } }))
    expect(probe.available).toBe(true)

    const resumed = probe.available
      ? await probe.ports.parent.resume({ resumeSessionId: PARENT_ID })
      : undefined

    // A bare `agents.resume()` returns a parent whose composition was never
    // mounted; the controller path reconstructs the persisted preset.
    expect(resolveAgent).toHaveBeenCalledWith(PARENT_ID)
    expect(resumed?.agent).toEqual(parent())
  })

  it('logs the controller refusal code, redacting session ids from an internal cause', async () => {
    const REAL_ID = 'session-cc7e052a-c9bb-42b6-9449-7a56cf751dff'
    const logs: string[] = []
    const internal = probeLocusChildPorts(hostCtx({
      sessionController: { resolveAgent: () => ({ error: Object.assign(new Error(`resume failed for session "${REAL_ID}": Error: boom`), { code: 'gateway/internal' }) }) },
    }), message => logs.push(message))
    await expect(internal.available
      ? internal.ports.parent.resume({ resumeSessionId: PARENT_ID })
      : undefined).resolves.toBeUndefined()
    const held = probeLocusChildPorts(hostCtx({
      sessionController: { resolveAgent: () => ({ error: Object.assign(new Error(`held ${REAL_ID}`), { code: 'session/writer-held' }) }) },
    }), message => logs.push(message))
    await (held.available ? held.ports.parent.resume({ resumeSessionId: PARENT_ID }) : undefined)

    expect(logs[0]).toMatch(/^dsh-pet locus parent resume refused: gateway\/internal \(.*boom\)$/)
    expect(logs[1]).toBe('dsh-pet locus parent resume refused: session/writer-held')
    expect(logs.join('\n')).not.toContain(REAL_ID)
  })

  it('treats a controller refusal and an absent controller as no parent', async () => {
    const refused = probeLocusChildPorts(hostCtx({
      sessionController: { resolveAgent: () => ({ error: 'not resumable' }) },
    }))
    await expect(refused.available
      ? refused.ports.parent.resume({ resumeSessionId: PARENT_ID })
      : undefined).resolves.toBeUndefined()

    // Without the controller, resume stays unavailable rather than falling
    // back to a path that yields an uncomposed parent.
    const bare = probeLocusChildPorts(hostCtx())
    await expect(bare.available
      ? bare.ports.parent.resume({ resumeSessionId: PARENT_ID })
      : undefined).resolves.toBeUndefined()
  })


  it('binds getProvider to the exact loaded subagent service, so creation can prove independence', async () => {
    const marked = probeLocusChildPorts(hostCtx({ independentContextProven: true }))
    expect(marked.available && typeof marked.ports.subagent.getProvider).toBe('function')
    expect(
      marked.available ? marked.ports.subagent.getProvider!(LOCUS_CHILD_PROVIDER) : undefined,
    ).toEqual({ inheritsParentContext: false, capabilities: { agentPreset: true } })
    expect(
      marked.available ? marked.ports.subagent.getProvider!('fork') : undefined,
    ).toBeUndefined()

    // Same host method, unproven lookup result: the port still exposes the
    // real function rather than fabricating an always-unproven stand-in, and
    // the caller (defaultProviderProvenIndependent) is what decides unproven.
    const unmarked = probeLocusChildPorts(hostCtx())
    expect(
      unmarked.available ? unmarked.ports.subagent.getProvider!(LOCUS_CHILD_PROVIDER) : 'unavailable',
    ).toBeUndefined()

    const noMethod = probeLocusChildPorts({
      get: (name: string) => name === 'subagents'
        ? { startActivation: vi.fn() }
        : name === 'agents' ? { get: vi.fn(), resume: vi.fn() } : undefined,
      on: () => () => {},
    })
    expect(noMethod).toEqual({ available: false, diagnostic: 'subagent-service-unavailable' })
  })

  it('creates through the official runtime without compat markers', async () => {
    const probe = probeLocusChildPorts(hostCtx({
      independentContextProven: true,
    }))
    expect(probe.available).toBe(true)

    const adapter = createLocusChildAdapter(probe.available ? probe.ports : ({} as never))
    await expect(adapter.createChild({ childId: CHILD_ID,
      parentSessionId: PARENT_ID,
      label: 'locus child',
      prompt: [{ type: 'text', text: 'seed' }],
    })).resolves.toMatchObject({ ok: true, created: true })
  })


  it('keeps creation unavailable while that capability is unproven', async () => {
    const probe = probeLocusChildPorts(hostCtx())

    const adapter = createLocusChildAdapter(probe.available ? probe.ports : ({} as never))
    await expect(adapter.createChild({ childId: CHILD_ID,
      parentSessionId: PARENT_ID,
      label: 'locus child',
      prompt: [{ type: 'text', text: 'seed' }],
    })).resolves.toEqual({ ok: false, reason: 'independent-context-unproven' })
  })

  it('requires a continuable direct child catalog row and the official delegation header', async () => {
    const direct = { id: CHILD_ID, kind: 'child', mode: 'continuable', parentId: PARENT_ID, depth: 1 }
    const find = (children: readonly unknown[], origin?: string) => {
      const probe = probeLocusChildPorts(hostCtx({ children, ...(origin === undefined ? {} : { origin }) }))
      if (!probe.available) throw new Error(probe.diagnostic)
      return probe.ports.proof!.findChild(PARENT_ID, CHILD_ID)
    }
    await expect(find([direct])).resolves.toEqual({ parentSessionId: PARENT_ID, childSessionId: CHILD_ID })
    await expect(find([])).resolves.toBeUndefined()
    for (const row of [
      { ...direct, kind: 'diagnostic' }, { ...direct, mode: 'one-shot' },
      { ...direct, parentId: 'session-other', depth: 2 }, { ...direct, parentId: undefined },
    ]) await expect(find([row])).rejects.toThrow('catalog evidence')
    await expect(find([direct], 'side')).rejects.toThrow('delegation')
  })
})
