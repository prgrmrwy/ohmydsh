import type { Context } from '@deepseek-ai/cordis'
import type { LlmAdapter } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, vi } from 'vitest'
import { forkQaChild, type QaActionDeps } from '../src/host/qa/action.js'
import { probeSubagentSeam, resolveLiveParent } from '../src/host/qa/subagents.js'

// Use one dependency graph throughout. The CLI distribution includes the real
// fork provider, while the package test graph only needs the spawn provider.
const cliPackage = process.env.DSH_PET_QA_OFFICIAL_PACKAGE
const resolveModule = createRequire(cliPackage ?? import.meta.url).resolve
const load = (id: string) => import(pathToFileURL(resolveModule(`@deepseek-ai/${id}`)).href)

async function runtime(root: string, runStep: () => Promise<void>) {
  const { Context: Root } = await load('cordis')
  const ctx: Context = new Root()
  try {
    await ctx.plugin((await load('dsh-session-store')).default)
    await ctx.plugin(await load('dsh-session-persistence-jsonl'), { root })
    await ctx.plugin((await load('dsh-session-data-persisted')).default)
    for (const id of ['dsh-session-query', 'dsh-agent', 'dsh-llm', 'dsh-tools', 'dsh-system-prompt', 'dsh-session-projection']) {
      await ctx.plugin((await load(id)).default)
    }
    await ctx.plugin(await load('dsh-tool-registry-native'))
    const Adapter: typeof LlmAdapter = (await load('dsh-llm')).LlmAdapter
    ctx.llm.registerAdapter(['fake'], new class extends Adapter {
      override async *stream() {
        await runStep()
        yield { type: 'finish' as const, reason: { kind: 'stop' as const } }
      }
    }())
    await ctx.plugin((await load('dsh-agent-loop')).default, { agents: null, maxParallelToolCalls: 1 })
    const cwd = await realpath(tmpdir())
    await ctx.plugin((await load('dsh-fs-local')).default, { cwd })
    await ctx.plugin((await load('dsh-working-directory')).default, { defaultDirectory: cwd })
    await ctx.plugin((await load('dsh-subagent')).default)
    await ctx.plugin(await load(cliPackage === undefined ? 'dsh-subagent-spawn-in-process' : 'dsh-subagent-fork-in-process'))
    const probe = probeSubagentSeam(ctx)
    if (!probe.available) throw new Error(probe.diagnostic)
    return { ctx, seam: probe.seam }
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}

it('preserves user identity when a cold QA child queues a busy follow-up, then records cancellation on that turn', async () => {
  const directory = await realpath(tmpdir())
  const root = await mkdtemp(join(directory, 'pet-qa-runtime-'))
  const parentId = SessionId('session-qa-parent')
  const childId = SessionId('session-qa-child')
  const releaseFirst = Promise.withResolvers<void>()
  const releaseSecond = Promise.withResolvers<void>()
  let writer: Awaited<ReturnType<typeof runtime>> | undefined
  let reader: Awaited<ReturnType<typeof runtime>> | undefined
  try {
    writer = await runtime(root, async () => undefined)
    const owner = await writer.ctx.agentLoop.create(parentId, { provider: 'fake', model: 'text' })
    if (cliPackage !== undefined) {
      await forkQaChild({ seam: writer.seam } as QaActionDeps, {
        childId, label: 'QA', parent: owner, source: { sessionId: parentId }, signal: AbortSignal.timeout(5000),
      })
    } else {
      await writer.ctx.subagents.startActivation({
        provider: 'spawn', childId, label: 'QA', parent: owner, prompt: [{ type: 'text', text: 'seed' }],
        signal: AbortSignal.timeout(5000), delivery: 'parent',
      })
    }
    const initial = writer
    await vi.waitFor(() => expect(initial.ctx.agents.get(childId)).toBeUndefined())
    await writer.ctx.sessions.flush(owner.session)
    await writer.ctx.fiber.dispose()
    writer = undefined

    let requests = 0
    reader = await runtime(root, async () => {
      if (++requests === 1) await releaseFirst.promise
      else await releaseSecond.promise
    })
    const { ctx, seam } = reader
    expect(ctx.agents.get(parentId)).toBeUndefined()
    expect(ctx.agents.get(childId)).toBeUndefined()
    const parent = await resolveLiveParent(seam, parentId)
    expect(parent).toBe(ctx.agents.get(parentId))
    if (parent === undefined) throw new Error('QA parent failed to resume')

    const claims: { id: string; rpcId?: string; turn: number }[] = []
    const outcomes: { turn: number; kind: string }[] = []
    seam.onPromptClaimed(({ agent, message, turn }) => {
      if (agent.id === childId && message.source?.kind === 'user') {
        claims.push({ id: message.id, rpcId: message.source.rpcId, turn })
      }
    })
    seam.onTurnEnded((session, event) => {
      if (session.id === childId) outcomes.push({ turn: event.data.turn, kind: event.data.reason.kind })
    })
    const start = vi.spyOn(ctx.subagents, 'startActivation')
    const send = vi.spyOn(ctx.subagents, 'sendMessage')
    const first = await seam.queuePrompt(parent, childId, 'cold question', 'qa-cold', AbortSignal.timeout(5000))
    await vi.waitFor(() => expect(requests).toBe(1))
    const restored = ctx.agents.get(childId)!
    const second = await seam.queuePrompt(parent, childId, 'busy follow-up', 'qa-busy', AbortSignal.timeout(5000))
    expect(claims).toEqual([{ id: first, rpcId: 'qa-cold', turn: 2 }])

    const cancelled = new AbortController()
    cancelled.abort(new Error('queue cancelled'))
    await expect(seam.queuePrompt(parent, childId, 'cancelled before acceptance', 'qa-rejected', cancelled.signal))
      .rejects.toThrow('queue cancelled')
    releaseFirst.resolve()
    await vi.waitFor(() => expect(requests).toBe(2))
    expect(second).not.toBe(first)
    expect(claims).toEqual([{ id: first, rpcId: 'qa-cold', turn: 2 }, { id: second, rpcId: 'qa-busy', turn: 3 }])
    expect(ctx.agents.get(childId)).toBe(restored)
    restored.cancel({ kind: 'user' })
    releaseSecond.resolve()
    await vi.waitFor(() => expect(ctx.agents.get(childId)).toBeUndefined())
    expect(outcomes).toEqual([{ turn: 2, kind: 'completed' }, { turn: 3, kind: 'aborted' }])
    expect(start).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()

    using observed = await ctx.sessionQuery.observeSession(childId, { projectionMode: 'none' })
    expect(observed.source).toBe('prepared')
    expect(observed.header).toMatchObject({ id: childId, origin: 'subagent', parentSession: parentId })
    expect(observed.events.filter(event => event.type === 'turn/end').map(event => event.data.reason.kind))
      .toEqual(['completed', 'completed', 'aborted'])
  } finally {
    releaseFirst.resolve()
    releaseSecond.resolve()
    await reader?.ctx.fiber.dispose()
    await writer?.ctx.fiber.dispose()
    if (!root.startsWith(join(directory, 'pet-qa-runtime-'))) throw new Error('unexpected QA test cleanup path')
    await rm(root, { recursive: true, force: true })
  }
}, 15_000)
