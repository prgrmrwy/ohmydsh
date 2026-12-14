/**
 * Proof that a Locus child's tool ceiling survives DSH 0.2.1, which dropped the
 * request-level `toolFilter` of a subagent start and IGNORES it silently.
 *
 * Everything below runs on the OFFICIAL runtime (real AgentLoop, SubagentRuntime,
 * PresetRegistry, ToolRuntime, jsonl persistence, `@deepseek-ai/dsh-tool-fs`),
 * and reads the one observation that cannot lie: the `tools` list the model
 * request actually carried (what `request/header` records). Only the unrelated
 * plugins' tools are stand-ins, registered in the GLOBAL layer like a real
 * Host plugin would.
 *
 * What it pins:
 * - a child started with `agentPreset: 'locus-child'` has no `write`/`edit`
 *   because the preset's tool-fs row (read from the real preset file) is
 *   read-only — the same runtime with the `locus-base` row would register them;
 * - global-layer tools a preset cannot hide are removed by Pet's own allow list
 *   (`applyLocusInheritedToolCeiling`), and without it they would reach the
 *   model — the control that shows why that half is load-bearing;
 * - safe tier request == old safe set, shell tier request == old shell set;
 * - after the child is released and cold-resumed, the persisted selection
 *   mounts the SAME preset again and the request surface is unchanged.
 */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SessionData from '@deepseek-ai/dsh-session-data-persisted'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Query from '@deepseek-ai/dsh-session-query'
import Agents from '@deepseek-ai/dsh-agent'
import Llm, { LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Projections from '@deepseek-ai/dsh-session-projection'
import Loop from '@deepseek-ai/dsh-agent-loop'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import PresetRegistry from '@deepseek-ai/dsh-agent-preset-registry'
import AgentDefaultModel from '@deepseek-ai/dsh-agent-default-model'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import nodePath from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyLocusInheritedToolCeiling,
  createLocusChildAdapter,
  probeLocusChildPorts,
} from '../src/host/locus/child.js'
import {
  attestLocusComposition,
  LOCUS_SAFE_TOOL_NAMES,
  LOCUS_FULL_ACCESS_TOOL_NAMES,
} from '../src/host/locus/composition.js'
import { LOCUS_BASE_PRESET, LOCUS_CHILD_PRESET } from '../src/host/locus/preset.js'
import { createLocusTurnObserver, type LocusInboxClaim } from '../src/host/locus/turn-observer.js'

const REPO = nodePath.resolve(import.meta.dirname, '../../..')

/** What the pre-0.2.1 runtime exposed to a child before the tier layer: filter ∩ preset. */
const OLD_SAFE = [...LOCUS_SAFE_TOOL_NAMES].sort()
const OLD_SHELL = [...OLD_SAFE, ...LOCUS_FULL_ACCESS_TOOL_NAMES].sort()

/** The `tool-fs` row config of a real preset file (the only part of it this graph can load). */
async function presetFsConfig(presetId: string): Promise<Record<string, unknown>> {
  const source = await readFile(nodePath.join(REPO, 'presets', presetId, 'agent.cordis.yml'), 'utf8')
  const row = source.split(/^- id: /m).find(block => block.startsWith('tool-fs\n'))
  expect(row, `${presetId} has a tool-fs row`).toBeDefined()
  const config: Record<string, unknown> = {}
  const section = row!.split(/^  config:\n/m)[1]
  for (const line of (section ?? '').split('\n')) {
    const match = line.match(/^    (\w+): (true|false)\s*$/)
    if (match === null) break
    config[match[1]!] = match[2] === 'true'
  }
  return config
}

function stub(name: string) {
  return defineTool({
    name,
    description: 'Synthetic probe.',
    parameters: {},
    output: { schema: { type: 'boolean' }, render: () => [{ type: 'text' as const, text: 'ok' }] },
    async execute() { return true },
  })
}

/** The model requests the runtime actually built, in order. */
class RecordingAdapter extends LlmAdapter {
  /** `tools` is what the request carried; `transcript` tells whose request it is. */
  readonly requests: { readonly tools: string[]; readonly transcript: string }[] = []
  readonly block = new Map<string, Promise<void>>()
  /** Requests for the child prompts only (the parent wakes on the settlement notice and asks too). */
  forPrompt(text: string): { readonly tools: string[] }[] {
    return this.requests.filter(request => request.transcript.includes(`"text":"${text}"`) && !request.transcript.includes('Background subagent'))
  }
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const transcript = JSON.stringify(options.messages ?? [])
    this.requests.push({ tools: (options.tools ?? []).map(tool => tool.name).sort(), transcript })
    for (const [marker, gate] of this.block) {
      if (transcript.includes(`"text":"${marker}"`)) await gate
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'ok' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

describe('Locus child lifecycle and tool ceiling on the official 0.3 runtime', () => {
  const cleanups: (() => Promise<void>)[] = []
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  })

  async function world(options: { readonly hostCeiling: boolean; readonly tier: () => 'safe' | 'shell' }) {
    const ctx = new Context()
    const cwd = mkdtempSync(nodePath.join(realpathSync(tmpdir()), 'locus-child-preset-'))
    const root = mkdtempSync(nodePath.join(realpathSync(tmpdir()), 'locus-child-preset-log-'))
    mkdirSync(cwd, { recursive: true })
    cleanups.push(async () => {
      await ctx.fiber.dispose()
      await rm(cwd, { recursive: true, force: true })
      await rm(root, { recursive: true, force: true })
    })
    await ctx.plugin(Llm)
    await ctx.plugin(SessionStore)
    await ctx.plugin(Persistence, { root })
    await ctx.plugin(SessionData)
    await ctx.plugin(Query)
    await ctx.plugin(Prompt, { persona: '' })
    await ctx.plugin(Tools)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(Agents)
    await ctx.plugin(Projections)
    await ctx.plugin(Loop, { agents: null, maxParallelToolCalls: 1 })
    await ctx.plugin(FsLocal, { cwd })
    await ctx.plugin(WorkingDirectory, { defaultDirectory: cwd })
    await ctx.plugin(Subagents)
    await ctx.plugin(Spawn, { providerName: 'spawn' })
    await ctx.plugin(Loader)
    await ctx.plugin(AgentDefaultModel, { provider: 'fake', model: 'text', reasoningEffort: undefined })
    const adapter = new RecordingAdapter()
    ctx.llm.registerAdapter(['fake'], adapter)

    // Other plugins' tools, registered where a Host plugin registers them: the
    // GLOBAL layer, which no preset can leave out.
    for (const name of ['memex_recall', 'collab_read']) ctx.tools.register(stub(name))

    // `read_image` is registered only while an attachment store is mounted. The
    // tool is never executed here, so a registration-only stand-in is enough.
    ctx.provide('attachments', { imageLimits: { mediaTypes: [], maxImageBytes: 0, maxMessageImageBytes: 0 } } as never)
    ctx.loader.builtins['locus-fs'] = ToolFs as never
    ctx.loader.builtins['locus-others'] = {
      name: 'locus-others',
      inject: ['tools'],
      apply(inner: Context) { for (const name of ['bash', 'skill', 'glob', 'grep', 'web_search']) inner.tools.register(stub(name)) },
    } as never
    await ctx.plugin(PresetRegistry, { default: LOCUS_BASE_PRESET })
    await ctx.agentPresets.register({
      id: LOCUS_BASE_PRESET,
      plugins: [
        { name: 'cordis:locus-fs', config: await presetFsConfig(LOCUS_BASE_PRESET) },
        { name: 'cordis:locus-others' },
      ],
    })
    await ctx.agentPresets.register({
      id: LOCUS_CHILD_PRESET,
      plugins: [
        { name: 'cordis:locus-fs', config: await presetFsConfig(LOCUS_CHILD_PRESET) },
        { name: 'cordis:locus-others' },
      ],
    })

    // The Host boundary Pet owns, on every publication of a locus child:
    // the inherited-tool ceiling (the function index.ts calls) and the tier layer.
    const children = new Set<string>()
    const claimKinds: { id: string; kind: string | undefined }[] = []
    ctx.on('agent/inbox/claimed', event => { claimKinds.push({ id: event.agent.id, kind: event.message.source?.kind }) })
    const published: { id: string; source: string; names: string[]; preset: string | undefined; headerPreset: string | undefined }[] = []
    const tierLayers = new WeakMap<object, () => void>()
    ctx.on('agent/created', ({ agent, source }) => {
      if (!children.has(agent.id)) return
      if (options.hostCeiling) applyLocusInheritedToolCeiling(agent.ctx.tools as never)
      const tools = agent.ctx.tools as unknown as { restrict(filter: { deny: readonly string[] }): () => void }
      if (options.tier() === 'safe') tierLayers.set(agent, tools.restrict({ deny: LOCUS_FULL_ACCESS_TOOL_NAMES }))
      // What Pet's publication readback sees at this exact boundary.
      published.push({
        id: agent.id,
        source: String(source),
        names: ctx.tools.getAll(agent).map(schema => schema.name),
        preset: ctx.agentPresets.composedPreset(agent.ctx),
        headerPreset: agent.session.header.agentPreset,
      })
    })

    const parentId = SessionId('locus-main')
    const parentHandle = await ctx.agents.create({
      sessionId: parentId,
      meta: { cwd, agentPreset: LOCUS_BASE_PRESET },
      agentOptions: { provider: 'fake', model: 'text' },
      setup: async agentCtx => { await ctx.agentPresets.mount(agentCtx, LOCUS_BASE_PRESET) },
    })
    cleanups.push(async () => { await parentHandle.dispose?.() })
    const logs: string[] = []
    const probe = probeLocusChildPorts(ctx as never)
    if (!probe.available) throw new Error(`locus child ports unavailable: ${probe.diagnostic}`)
    const adapterPort = createLocusChildAdapter({ ...probe.ports, log: message => { logs.push(message) } })
    return { ctx, adapter, logs, published, claimKinds, children, parentId, parent: parentHandle.agent, ports: probe.ports, adapterPort }
  }

  async function settle(adapter: RecordingAdapter, prompt: string): Promise<void> {
    const deadline = Date.now() + 10_000
    while (adapter.forPrompt(prompt).length < 1 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
    if (adapter.forPrompt(prompt).length < 1) throw new Error(`no model request for ${prompt}`)
  }

  it('registers the official default patch tool and suppresses it in Pet preset tool-fs rows', async () => {
    const w = await world({ hostCeiling: true, tier: () => 'safe' })
    const cases = [
      { id: 'default-files', config: {}, expected: ['read', 'read_image', 'write', 'edit', 'apply_patch'] },
      { id: LOCUS_BASE_PRESET, config: { applyPatch: false }, expected: ['read', 'read_image', 'write', 'edit'] },
      { id: 'dsh-pet-executor', config: { applyPatch: false }, expected: ['read', 'read_image', 'write', 'edit'] },
      { id: LOCUS_CHILD_PRESET, config: { read: true, readImage: true, write: false, edit: false }, expected: ['read', 'read_image'] },
    ]
    for (const { id, config, expected } of cases) {
      if (id !== 'default-files') expect(await presetFsConfig(id)).toEqual(config)
      if (id !== LOCUS_BASE_PRESET && id !== LOCUS_CHILD_PRESET) {
        await w.ctx.agentPresets.register({ id, plugins: [{ name: 'cordis:locus-fs', config }] })
      }
      const handle = await w.ctx.agents.create({
        sessionId: SessionId(`probe-${id}`),
        meta: { cwd: w.parent.session.header.cwd, agentPreset: id },
        agentOptions: { provider: 'fake', model: 'text' },
        setup: async ctx => { await w.ctx.agentPresets.mount(ctx, id) },
      })
      const fileNames = (tools: readonly { name: string }[]) => tools.map(tool => tool.name)
        .filter(name => cases[0]!.expected.includes(name)).sort()
      expect(fileNames(w.ctx.tools.getAll(handle.agent))).toEqual([...expected].sort())
      const ptc = new PtcToolRegistry(handle.agent.ctx, { name: 'run_code' })
      ptc.mountRoot()
      expect(w.ctx.tools.getAll(handle.agent).map(tool => tool.name)).toEqual(['run_code'])
      expect(fileNames(ptc.bindings(handle.agent))).toEqual([...expected].sort())
      await handle.dispose()
    }
  })

  it('safe tier: the model request carries exactly the old safe set, and survives release + cold resume on the same preset', async () => {
    const w = await world({ hostCeiling: true, tier: () => 'safe' })
    const childId = 'locus-child-safe'
    w.children.add(childId)

    // Control: the base preset registers the file-writing tools (so the child
    // preset's read-only row is what removes them), plus the global tools.
    const parentTools = w.ctx.tools.getAll(w.parent).map(schema => schema.name)
    expect(parentTools).toEqual(expect.arrayContaining(['write', 'edit', 'memex_recall', 'collab_read']))

    const created = await w.adapterPort.createChild({
      parentSessionId: w.parentId,
      childId,
      label: 'entry',
      prompt: [{ type: 'text', text: 'first' }],
    })
    expect(created, JSON.stringify([created, w.logs])).toMatchObject({ ok: true, created: true })
    // Measured on rc.5: as with the earlier runtime, the first prompt is already
    // claimed when `startActivation` returns (Pet's first-prompt gating relies on
    // the claim preceding the durable binding, which this ordering preserves).
    expect(w.claimKinds.filter(claim => claim.id === childId)).toHaveLength(1)
    await settle(w.adapter, 'first')

    // The request header's tools == the old filter ∩ preset, tier safe.
    expect(w.adapter.forPrompt('first')[0]!.tools).toEqual(OLD_SAFE)
    // `delivery: 'parent'`: settling woke the parent with the settlement notice,
    // as the earlier runtime did (the parent's own, wider request is not the child's).
    const deadline = Date.now() + 10_000
    while (!w.adapter.requests.some(request => request.transcript.includes('Background subagent')) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    expect(w.adapter.requests.some(request => request.transcript.includes('Background subagent'))).toBe(true)

    // Evidence for the turn-observer's first-turn exemption list: on the real
    // 0.2.1 runtime (with working-directory installed) the child's first claim is
    // the Pet-queued prompt alone — no `working-directory` notice appears unless
    // the directory changes, and `subagent-settled` goes to the PARENT's inbox.
    expect(w.claimKinds.filter(claim => claim.id === childId).map(claim => claim.kind)).toEqual(['agent-message'])
    expect(w.claimKinds.filter(claim => claim.id === w.parentId).map(claim => claim.kind)).toContain('subagent-settled')

    // The child unloads once its first activation settles, so everything about
    // the first publication is read at the publication boundary itself.
    const first = w.published[0]!
    const attestation = attestLocusComposition(first.names, 'safe')
    expect(attestation, JSON.stringify(first)).toMatchObject({ ok: true, leaks: [] })
    expect(first.preset).toBe(LOCUS_CHILD_PRESET)
    expect(first.headerPreset).toBe(LOCUS_CHILD_PRESET)
    const persisted = await (w.ctx as any).sessionQuery.observeSession(childId)
    try {
      expect(persisted.events.some((event: any) =>
        event.type === 'agent-preset/selected' && event.data.agentPreset === LOCUS_CHILD_PRESET)).toBe(true)
    } finally { persisted[Symbol.dispose]?.() }

    // Release the resident activation (compensation port), then queue a prompt:
    // the runtime cold-resumes the child from its persisted descriptor.
    await w.ports.compensation!.release({ parent: w.parent, childId, signal: new AbortController().signal })
    await w.ports.inbox!.queuePrompt(w.parent, childId, [{ type: 'text', text: 'second' }], { kind: 'user' }, new AbortController().signal)
    await settle(w.adapter, 'second')

    // A second publication, this time a cold resume, composed the SAME preset
    // from the persisted selection and read back the same safe surface.
    const resumed = w.published.at(-1)!
    expect(w.published).toHaveLength(2)
    expect(resumed.source).not.toBe(first.source)
    expect(resumed.preset).toBe(LOCUS_CHILD_PRESET)
    expect(attestLocusComposition(resumed.names, 'safe')).toMatchObject({ ok: true, leaks: [] })
    expect(w.adapter.forPrompt('second')[0]!.tools).toEqual(OLD_SAFE)
  })

  it('correlates the first relay, then cold-resumes and queues a busy-time user message on the next turn', async () => {
    const w = await world({ hostCeiling: true, tier: () => 'safe' })
    const childId = 'locus-queue-entry'
    w.children.add(childId)
    const gate = Promise.withResolvers<void>()
    w.adapter.block.set('cold-wake-marker', gate.promise)
    const claims: (LocusInboxClaim & { rpcId?: string })[] = []
    const firstDelivery = {
      deliveryId: 'first-delivery', executionId: 'first-execution',
      correlation: { endpoint: { chatId: 'entry' }, locusId: 'locus-queue', sessionId: childId },
    }
    const turns = createLocusTurnObserver({
      onClaimed: listener => w.ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
        if (agent.id !== childId) return
        const claim = {
          childSessionId: childId, messageId: message.id, turn, sourceKind: message.source.kind,
          initialRelay: w.ports.isInitialRelay!(agent, message.id),
          rpcId: message.source.kind === 'user' ? message.source.rpcId : undefined,
        }
        claims.push(claim)
        listener(claim)
      }),
      onTurnEnd: listener => w.ctx.on('session/event', (session, event) => {
        if (session.id === childId && event.type === 'turn/end') listener({ childSessionId: childId, turn: event.data.turn, outcome: 'completed' })
      }),
      lookup: { find: () => undefined, findInitialRelay: () => firstDelivery },
    })
    const routed: string[] = []
    turns.subscribe(event => { if (event.phase === 'started') routed.push(event.deliveryId) })
    const prompt = vi.spyOn(w.ctx.subagents, 'prompt')
    const sendMessage = vi.spyOn(w.ctx.subagents, 'sendMessage')
    try {
      const receipt = await w.adapterPort.createChild({ parentSessionId: w.parentId, childId, label: 'entry', prompt: [{ type: 'text', text: 'first-relay-marker' }] })
      expect(receipt).toMatchObject({ ok: true, created: true })
      expect(claims[0]).toMatchObject({ messageId: receipt.ok ? receipt.messageId : '', sourceKind: 'agent-message', initialRelay: true })
      expect(routed).toEqual([firstDelivery.deliveryId])
      const firstAgent = w.ctx.agents.get(SessionId(childId))
      await vi.waitFor(() => expect(w.ctx.agents.get(SessionId(childId))).toBeUndefined())

      const cold = await w.adapterPort.queuePrompt({ text: 'cold-wake-marker' })
      expect(cold).toMatchObject({ ok: true })
      await settle(w.adapter, 'cold-wake-marker')
      const recovered = w.ctx.agents.get(SessionId(childId))!
      expect(recovered).toBeDefined()
      expect(recovered).not.toBe(firstAgent)
      expect(w.ctx.subagents.rootOf(recovered)).toBe(w.parent)
      await expect(w.ports.compensation!.release({ parent: w.parent, childId, signal: new AbortController().signal })).rejects.toThrow('current owned instance')
      expect(w.ctx.agents.get(SessionId(childId))).toBe(recovered)

      const next = await w.adapterPort.queuePrompt({ text: 'next-user-marker' })
      expect(next).toMatchObject({ ok: true })
      if (!next.ok || !cold.ok) throw new Error('expected both queue receipts')
      expect(recovered.inbox.nextTurn.map(message => message.id)).toEqual([next.messageId])
      expect(recovered.inbox.nextStep).toHaveLength(0)
      expect(claims.some(claim => claim.messageId === next.messageId)).toBe(false)
      gate.resolve()
      await vi.waitFor(() => expect(claims.find(claim => claim.messageId === next.messageId)).toMatchObject({ sourceKind: 'user', initialRelay: false, rpcId: expect.any(String) }))
      const coldClaim = claims.find(claim => claim.messageId === cold.messageId)!
      const nextClaim = claims.find(claim => claim.messageId === next.messageId)!
      expect(coldClaim.sourceKind).toBe('user')
      expect(nextClaim.turn).toBe(coldClaim.turn + 1)
      expect(prompt.mock.calls.map(([request]) => [request.delivery, request.requestId])).toEqual([
        ['queue', coldClaim.rpcId], ['queue', nextClaim.rpcId],
      ])
      expect(nextClaim.rpcId).not.toBe(coldClaim.rpcId)
      expect(sendMessage).not.toHaveBeenCalled()
    } finally {
      gate.resolve()
      turns.dispose()
    }
  })

  it('disposes a fresh current activation using its receipt while leaving its live sibling alone', async () => {
    const w = await world({ hostCeiling: true, tier: () => 'safe' })
    const gate = Promise.withResolvers<void>()
    const siblingGate = Promise.withResolvers<void>()
    w.adapter.block.set('release-target-marker', gate.promise)
    w.adapter.block.set('release-sibling-marker', siblingGate.promise)
    const start = async (id: string, marker: string) => {
      w.children.add(id)
      const adapter = createLocusChildAdapter(w.ports)
      try {
        expect(await adapter.createChild({ childId: id, parentSessionId: w.parentId, label: id, prompt: [{ type: 'text', text: marker }] })).toMatchObject({ ok: true })
      } finally {
        adapter.dispose()
      }
      await settle(w.adapter, marker)
      return w.ctx.agents.get(SessionId(id))!
    }
    try {
      const sibling = await start('release-sibling', 'release-sibling-marker')
      const target = await start('release-target', 'release-target-marker')
      const release = w.ports.compensation!.release.bind(w.ports.compensation)
      const signal = new AbortController().signal
      await expect(release({ parent: { ...w.parent }, childId: target.id, signal })).rejects.toThrow('parent is no longer current')
      expect(w.ctx.agents.get(target.id)).toBe(target)
      const pending = await w.ports.inbox!.queuePrompt(w.parent, target.id, [{ type: 'text', text: 'pending-user-marker' }], { kind: 'user' }, signal)
      await expect(release({ parent: w.parent, childId: target.id, signal })).rejects.toThrow('pending input')
      expect(target.inbox.nextTurn.map(message => message.id)).toEqual([pending])
      gate.resolve()
      await vi.waitFor(() => expect(w.ctx.agents.get(target.id)).toBeUndefined())

      const disposeGate = Promise.withResolvers<void>()
      w.adapter.block.set('dispose-marker', disposeGate.promise)
      const disposable = await start('disposable-target', 'dispose-marker')
      const closing = release({ parent: w.parent, childId: disposable.id, signal })
      disposeGate.resolve()
      await closing
      expect(w.ctx.agents.get(disposable.id)).toBeUndefined()
      expect(w.ctx.agents.get(sibling.id)).toBe(sibling)
    } finally {
      gate.resolve()
      siblingGate.resolve()
    }
  })

  it('spec Scenario "冷恢复保留独立历史"', async () => {
    const w = await world({ hostCeiling: true, tier: () => 'safe' })
    const childId = 'locus-child-history'
    w.children.add(childId)
    await w.adapterPort.createChild({
      parentSessionId: w.parentId, childId, label: 'entry', prompt: [{ type: 'text', text: 'history-first' }],
    })
    await settle(w.adapter, 'history-first')
    // The parent accumulates history of its own: the settlement notice it was woken with.
    const deadline = Date.now() + 10_000
    while (!w.adapter.requests.some(request => request.transcript.includes('Background subagent')) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    expect(w.adapter.requests.some(request => request.transcript.includes('Background subagent'))).toBe(true)

    // Host restart in miniature: release the resident child, then wake it again.
    await w.ports.compensation!.release({ parent: w.parent, childId, signal: new AbortController().signal })
    await w.ports.inbox!.queuePrompt(w.parent, childId, [{ type: 'text', text: 'history-second' }], { kind: 'user' }, new AbortController().signal)
    const deadlineSecond = Date.now() + 10_000
    const resumedRequests = () => w.adapter.requests.filter(request => request.transcript.includes('"text":"history-second"'))
    while (resumedRequests().length < 1 && Date.now() < deadlineSecond) await new Promise(resolve => setTimeout(resolve, 10))
    const [resumed] = resumedRequests()
    expect(resumed, 'no model request for the resumed prompt').toBeDefined()

    // The SAME child comes back with its OWN earlier turn ...
    expect(resumed!.transcript).toContain('"text":"history-first"')
    // ... and nothing from the parent's history is inserted into it.
    expect(resumed!.transcript).not.toContain('Background subagent')
    const publications = w.published.filter(item => item.id === childId)
    expect(publications).toHaveLength(2)
    expect(publications.at(-1)!.preset).toBe(LOCUS_CHILD_PRESET)
  })

  it('shell tier: the request carries exactly the old shell set (safe + bash + skill)', async () => {
    const w = await world({ hostCeiling: true, tier: () => 'shell' })
    const childId = 'locus-child-shell'
    w.children.add(childId)
    await w.adapterPort.createChild({
      parentSessionId: w.parentId, childId, label: 'entry', prompt: [{ type: 'text', text: 'first' }],
    })
    await settle(w.adapter, 'first')
    const tools = w.adapter.forPrompt('first')[0]!.tools
    expect(tools).toEqual(OLD_SHELL)
    expect(tools).not.toContain('write')
    expect(tools).not.toContain('edit')
  })

  it('control: without Pet\'s own allow list the preset alone lets other plugins\' global tools through', async () => {
    const w = await world({ hostCeiling: false, tier: () => 'safe' })
    const childId = 'locus-child-no-ceiling'
    w.children.add(childId)
    await w.adapterPort.createChild({
      parentSessionId: w.parentId, childId, label: 'entry', prompt: [{ type: 'text', text: 'first' }],
    })
    await settle(w.adapter, 'first')
    const tools = w.adapter.forPrompt('first')[0]!.tools
    // The preset DID remove write/edit ...
    expect(tools).not.toContain('write')
    expect(tools).not.toContain('edit')
    // ... but it cannot remove tools registered globally, which is exactly the
    // gap the host-applied ceiling closes (and publication attestation checks).
    expect(tools).toEqual(expect.arrayContaining(['memex_recall', 'collab_read']))
    expect(attestLocusComposition(tools, 'safe')).toMatchObject({ ok: false, reason: 'leaked' })
  })
})
