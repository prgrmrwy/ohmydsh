import { SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it, vi } from 'vitest'
import { probeSubagentSeam, resolveLiveParent } from '../src/host/qa/subagents.js'
import type { HostContextLike, LiveAgentLike } from '../src/host/qa/subagents.js'

const CHILD = SessionId('qa-child')
const PARENT = SessionId('qa-parent')
const parent = { id: PARENT } as LiveAgentLike

function hostContext(overrides: Record<string, unknown> = {}) {
  const childLookup = vi.fn((): LiveAgentLike | undefined => undefined)
  const rootOf = vi.fn((_agent: LiveAgentLike) => parent)
  const parentLookup = vi.fn((): LiveAgentLike | undefined => parent)
  const resume = vi.fn(async () => ({ agent: parent, dispose: async () => {} }))
  const listDescendants = vi.fn(async (): Promise<unknown[]> => [
    { kind: 'child', id: CHILD, parentId: PARENT, depth: 1, mode: 'continuable' },
  ])
  const prompt = vi.fn(async () => ({ messageId: 'message-7' }))
  const releaseObservation = vi.fn()
  const observeSession = vi.fn(async (): Promise<{ header: unknown; [Symbol.dispose](): void }> => ({
    header: { origin: 'subagent', id: CHILD, parentSession: PARENT },
    [Symbol.dispose]: releaseObservation,
  }))
  const services: Record<string, unknown> = {
    agents: { get: (id: string) => id === PARENT ? parentLookup() : childLookup(), resume },
    subagents: { startActivation: vi.fn(), rootOf, listDescendants, prompt },
    sessionQuery: { observeSession },
    ...overrides,
  }
  const ctx: HostContextLike = { get: name => services[name], on: () => () => undefined }
  return { ctx, parentLookup, childLookup, rootOf, resume, listDescendants, prompt, observeSession, releaseObservation }
}

function requireSeam(ctx: HostContextLike) {
  const probe = probeSubagentSeam(ctx)
  if (!probe.available) throw new Error(probe.diagnostic)
  return probe.seam
}

function queue(ctx: HostContextLike, author = parent, signal = AbortSignal.timeout(1000)) {
  return requireSeam(ctx).queuePrompt(author, CHILD, '问题', 'qa-request-7', signal)
}

function diagnostic(ctx: HostContextLike) {
  const probe = probeSubagentSeam(ctx)
  expect(probe.available).toBe(false)
  return probe.available ? undefined : probe.diagnostic
}

describe('probing the QA subagent seam', () => {
  it('probes the official services or returns a named diagnostic', () => {
    expect(probeSubagentSeam(hostContext().ctx).available).toBe(true)
    expect(diagnostic(hostContext({ agents: undefined }).ctx)).toContain('agents')
    expect(diagnostic(hostContext({ subagents: undefined }).ctx)).toContain('subagents')
    expect(diagnostic(hostContext({ subagents: { startActivation() {}, rootOf() {}, sendMessage() {} } }).ctx)).toContain('prompt')
    expect(diagnostic(hostContext({ sessionQuery: undefined }).ctx)).toContain('sessionQuery')
    expect(diagnostic({ get: hostContext().ctx.get! })).toContain('事件')
  })

  it('passes the same request identity and cancellation through official queue', async () => {
    const runtime = hostContext()
    const signal = AbortSignal.timeout(1000)
    await expect(queue(runtime.ctx, parent, signal)).resolves.toBe('message-7')
    expect(runtime.prompt).toHaveBeenCalledWith({
      childSessionId: CHILD,
      delivery: 'queue',
      requestId: 'qa-request-7',
      content: [{ type: 'text', text: '问题' }],
    }, signal)
    expect(runtime.listDescendants).toHaveBeenCalledWith(PARENT, signal)
    expect(runtime.observeSession).toHaveBeenCalledWith(CHILD, { signal, projectionMode: 'none' })
    expect(runtime.releaseObservation).toHaveBeenCalledOnce()
  })

  it.each([
    { kind: 'diagnostic', id: CHILD, parentId: PARENT, depth: 1 },
    { kind: 'child', id: CHILD, parentId: PARENT, depth: 1, mode: 'external' },
    { kind: 'child', id: CHILD, parentId: 'other', depth: 2, mode: 'continuable' },
  ])('refuses an unproven catalog entry', async entry => {
    const runtime = hostContext()
    runtime.listDescendants.mockResolvedValue([entry])
    await expect(queue(runtime.ctx)).rejects.toThrow(/catalog/)
    expect(runtime.prompt).not.toHaveBeenCalled()
  })

  it('refuses side origin, incorrect direct parent, and a replaced live parent', async () => {
    const runtime = hostContext()
    for (const header of [
      { id: CHILD, origin: 'side', parentSession: PARENT },
      { id: CHILD, origin: 'subagent', parentSession: 'other' },
    ]) {
      runtime.observeSession.mockResolvedValueOnce({ header, [Symbol.dispose]: runtime.releaseObservation })
      await expect(queue(runtime.ctx)).rejects.toThrow(/identity/)
    }
    await expect(queue(runtime.ctx, { ...parent })).rejects.toThrow(/identity/)
    expect(runtime.prompt).not.toHaveBeenCalled()
    expect(runtime.releaseObservation).toHaveBeenCalledTimes(2)
  })

  it('rejects a receipt without a usable accepted message id', async () => {
    const runtime = hostContext()
    runtime.prompt.mockResolvedValueOnce({ messageId: ' ' })
    await expect(queue(runtime.ctx)).rejects.toThrow(/accepted message id/)
  })

  it('refuses a replaced parent after awaiting proof', async () => {
    const runtime = hostContext()
    runtime.parentLookup.mockReturnValueOnce(parent).mockReturnValue({ ...parent })
    await expect(queue(runtime.ctx)).rejects.toThrow(/identity/)
    expect(runtime.prompt).not.toHaveBeenCalled()
  })

  it('requires the direct parent and correct live root for a resident child', async () => {
    const runtime = hostContext()
    const child = { id: CHILD, session: { header: { origin: 'subagent', parentSession: PARENT } } } as LiveAgentLike
    runtime.childLookup.mockReturnValue(child)
    runtime.rootOf.mockImplementation(agent => agent)
    await expect(queue(runtime.ctx)).rejects.toThrow(/resident child identity/)
    runtime.rootOf.mockReturnValue(parent)
    runtime.childLookup.mockReturnValue({ ...child, session: { header: { origin: 'subagent', parentSession: 'sibling' } } } as unknown as LiveAgentLike)
    await expect(queue(runtime.ctx)).rejects.toThrow(/resident child identity/)
    expect(runtime.prompt).not.toHaveBeenCalled()
    runtime.childLookup.mockReturnValue(child)
    await expect(queue(runtime.ctx)).resolves.toBe('message-7')
  })

  it('refuses a binding revoked while gathering child proof', async () => {
    const runtime = hostContext()
    let authorized = true
    runtime.observeSession.mockImplementationOnce(async () => {
      authorized = false
      return { header: { origin: 'subagent', id: CHILD, parentSession: PARENT }, [Symbol.dispose]: runtime.releaseObservation }
    })
    await expect(requireSeam(runtime.ctx).queuePrompt(parent, CHILD, 'q', 'qa-request', AbortSignal.timeout(1000), () => authorized))
      .rejects.toThrow(/binding changed/)
    expect(runtime.prompt).not.toHaveBeenCalled()
  })

  it('cancels before acceptance even if the catalog and query ignore cancellation', async () => {
    const runtime = hostContext()
    const controller = new AbortController()
    runtime.observeSession.mockImplementationOnce(async () => {
      controller.abort(new Error('cancel QA request'))
      return { header: { origin: 'subagent', id: CHILD, parentSession: PARENT }, [Symbol.dispose]: runtime.releaseObservation }
    })
    await expect(queue(runtime.ctx, parent, controller.signal)).rejects.toThrow('cancel QA request')
    expect(runtime.prompt).not.toHaveBeenCalled()
    expect(runtime.releaseObservation).toHaveBeenCalledOnce()
  })

})

describe('resolving a live parent', () => {
  it('uses the resident agent without resuming', async () => {
    const runtime = hostContext()
    await expect(resolveLiveParent(requireSeam(runtime.ctx), PARENT)).resolves.toBe(parent)
    expect(runtime.resume).not.toHaveBeenCalled()
  })

  it('rechecks the registry after resuming', async () => {
    const runtime = hostContext()
    runtime.parentLookup.mockReturnValueOnce(undefined)
    await expect(resolveLiveParent(requireSeam(runtime.ctx), PARENT)).resolves.toBe(parent)
    expect(runtime.resume).toHaveBeenCalledWith({ resumeSessionId: PARENT })
  })

  it('reports an unresumable session as absent', async () => {
    const runtime = hostContext()
    runtime.parentLookup.mockReturnValue(undefined)
    runtime.resume.mockRejectedValueOnce(new Error('cannot resume'))
    await expect(resolveLiveParent(requireSeam(runtime.ctx), PARENT)).resolves.toBeUndefined()
  })
})
