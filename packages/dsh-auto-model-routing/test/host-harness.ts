/** Real AgentLoop Host harness for the plugin (test-only; shared by host and settings tests). */
import { expect } from 'vitest'
import { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Agents, { installModelSelection } from '@deepseek-ai/dsh-agent'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SessionData from '@deepseek-ai/dsh-session-data-persisted'
import Projections from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import Llm, { LlmAdapter, ToolCallId, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import Loop from '@deepseek-ai/dsh-agent-loop'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as plugin from '../src/index.js'
import { fakeJev, type Reply } from './fake-jev.js'

export const SECRET = 'sk-or-test-SECRET'
export let cleanup: (() => Promise<void>) | undefined
export async function closeHarness() { await cleanup?.(); cleanup = undefined }

export async function harness(reply: Reply, options: { reject?: () => boolean; selectFails?: boolean; answer?: () => string; defaultAuto?: boolean; storedKey?: string; session?: 'empty-fork' | 'restore'; config?: Record<string, unknown>; model?: string; toolCalls?: () => number; streamGate?: () => Promise<void> | undefined; failRequest?: (callIndex: number) => boolean } = {}) {
 const selections: unknown[] = []
 const home = mkdtempSync(join(tmpdir(), 'router-host-'))
 mkdirSync(join(home, 'plugins/dsh-auto-model-routing'), { recursive: true }); writeFileSync(join(home, 'plugins/dsh-auto-model-routing/config.json'), JSON.stringify(options.config ?? (options.defaultAuto ? { defaultMode: 'AUTO' } : {})))
 const jev = await fakeJev(reply)
 const ctx = new Context()
 const calls: GenerateOptions[] = []
 const routes = new Map<string, { fetch: (r: Request) => Promise<Response> }>()
 let agent: Awaited<ReturnType<typeof ctx.agents.create>>['agent'] | undefined
 class Adapter extends LlmAdapter {
  async listModels(provider: string) { return (provider === 'codex' ? ['gpt-6-luna','gpt-6.1-sol'] : ['claude-haiku-5-5','claude-sonnet-5-5','claude-opus-5-5']).map(id => ({ provider, id, name: id })) }
  async resolveModel(provider: string, model: string) { return { provider, id: model, name: model, reasoning: { efforts: ['low', 'medium', 'high', 'xhigh', 'max'].map(id => ({ id: ReasoningEffortId(id), name: id })) } } }
  async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
   calls.push(request)
   await options.streamGate?.()
   if (options.failRequest?.(calls.length)) { yield { type: 'finish', reason: { kind: 'error', failure: { message: 'temporary', code: 'TEMP' } } } as never; return }
   // A request may ask for tool calls first, so one turn issues several requests.
   if ((options.toolCalls?.() ?? 0) > 0) {
    const id = ToolCallId(`call-${calls.length}`)
    yield { type: 'block-start', index: 0, blockType: 'tool-call' }
    yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'noop', arguments: '{}' } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
    return
   }
   const text = options.answer?.()
   if (text) {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
   }
   yield { type: 'finish', reason: { kind: 'stop' } }
  }
 }
 ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([{ source: 'process', values: options.storedKey === undefined ? { OPENROUTER_API_KEY: SECRET } : {} }]) as never)
 let storedKey = options.storedKey
 // Optional test seam (storedKey path only): hold credential resolution mid-judgement.
 let credentialGate: Promise<void> | undefined
 let reachedGate: (() => void) | undefined
 /** Holds credential resolution; `reached` resolves once a judgement is waiting on it. */
 const holdCredentials = () => { let release!: () => void; const reached = new Promise<void>(done => { reachedGate = done }); credentialGate = new Promise<void>(done => { release = () => { credentialGate = undefined; done() } }); return Object.assign(() => release(), { reached }) }
 if (options.storedKey !== undefined) ctx.provide('credentials', {
  describe: async () => ({ configured: Boolean(storedKey), source: 'file', writable: true }),
  resolve: async () => { if (credentialGate) { reachedGate?.(); reachedGate = undefined } await credentialGate; return storedKey ? { value: storedKey, source: 'file' } : undefined },
  set: async (_ref: unknown, value: string) => { storedKey = value },
  unset: async () => { storedKey = undefined },
 } as never)
 const forks: { dispose(): unknown }[] = []
 for (const p of [SessionStore, SessionData, Projections, Agents, Prompt, Tools, Llm]) forks.push(await ctx.plugin(p))
 forks.push(await ctx.plugin(NativeToolRegistry))
 forks.push(await ctx.plugin(Loop))
 ctx.llm.registerAdapter(['test','claude','codex'], new Adapter())
 ctx.tools.register(defineTool({ name: 'noop', description: 'Test tool used to make a turn issue several requests', parameters: {}, output: { schema: { type: 'object', additionalProperties: false, properties: {} }, render: () => [{ type: 'text', text: 'ok' }] }, execute: async () => ({}) }))
 ctx.provide('subagentModelSelection' as never, { allowedRoutes: () => [
  { provider: 'claude', model: 'claude-haiku-5-5' }, { provider: 'claude', model: 'claude-sonnet-5-5' }, { provider: 'claude', model: 'claude-opus-5-5' },
  { provider: 'codex', model: 'gpt-6-luna' }, { provider: 'codex', model: 'gpt-6.1-sol' },
 ] } as never)
 ctx.provide('connection', { fetch: { register(route: { path: string; fetch: (r: Request) => Promise<Response> }) { routes.set(route.path, route); return async () => { routes.delete(route.path) } } } } as never)
 ctx.provide('sessionController', {
  resolveAgent: async (id: string) => { const found = agent?.id === id ? agent : ctx.agents.get(SessionId(id)); return found ? { agent: found } : { error: new Error('unknown') } },
  selectModel: async (request: { sessionId: string; provider: string; model: string; reasoningEffort?: string }) => {
    selections.push(request); if (options.selectFails) throw new Error('model unavailable')
    // 0.2.2 official behaviour: the selection is recorded through the agent's own model (see SessionCommandController.selectModel).
    const target = agent?.id === request.sessionId ? agent : ctx.agents.get(SessionId(request.sessionId))
    const selected = { provider: request.provider, model: request.model, ...(request.reasoningEffort ? { reasoningEffort: ReasoningEffortId(request.reasoningEffort) } : {}) }
    target?.model.select(selected)
    return { selected }
  },
 } as never)
 let routing = await ctx.plugin(plugin, { home, jevBase: jev.base, jevTimeoutMs: 300 })
 await expect.poll(() => routes.size).toBe(9)
 const initial = { provider: 'test', model: options.model ?? 'claude-opus-5-5', reasoningEffort: ReasoningEffortId('medium') }
 const sessionId = SessionId(`host-${Math.random()}`)
 const createOptions = {
  agentOptions: initial,
  setup(c: Context) {
   installModelSelection(c)
   if (options.reject) c.on('agent/pre-step', async (_p, next) => options.reject!() ? { kind: 'reject' } : next())
  },
 }
 const handle = options.session === 'restore'
  ? await ctx.agents.createFromData(await ctx.sessionData.create(sessionId), { ...createOptions, mode: 'restore' })
  : await ctx.agents.create({ ...createOptions, sessionId, ...(options.session === 'empty-fork' ? { meta: { isSeeded: true }, inheritedEventCount: SessionLogOffset(0), seed: [] } : {}) })
 agent = handle.agent
 /** The official selection of a session: 0.2.2 keeps it on the agent's own model (test shim for the former `ModelSelectionRef`). */
 const selectionOf = (target: typeof handle.agent) => ({ get current() { return target.model.current() }, set current(next) { if (next) target.model.select(next) } })
 const selection = selectionOf(agent)
 const extra: { dispose(): unknown }[] = []
 /** A second main session in the same Host (test-only), starting from the same picker selection. */
 const createAgent = async (id: string) => {
  const other = await ctx.agents.create({ sessionId: SessionId(id), agentOptions: initial, setup(c) { installModelSelection(c) } })
  const sel = selectionOf(other.agent)
  extra.push(other)
  const { FileStateStore } = await import('../src/state.js')
  new FileStateStore(join(home, 'state/auto-model-routing/sessions')).set(other.agent.id, { mode: 'AUTO' })
  return { agent: other.agent, selection: sel, dispose: async () => { extra.splice(extra.indexOf(other), 1); await other.dispose() }, run: async (text: string) => { other.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })); await other.agent.whenIdle() } }
 }
 const invoke = async (op: string, body: unknown) => (await routes.get(`/api/auto-model-routing.${op}`)!.fetch(new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) }))).json()
 const configure = (value: unknown) => writeFileSync(join(home, 'plugins/dsh-auto-model-routing/config.json'), typeof value === 'string' ? value : JSON.stringify(value))
 const run = async (text: string) => { agent!.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })); await agent!.whenIdle() }
 cleanup = async () => { for (const e of extra.reverse()) await e.dispose(); await handle.dispose(); await routing.dispose(); for (const f of forks.reverse()) await f.dispose(); await jev.close() }
 // Simulate a Host restart for this plugin: all its memory is dropped, only the state directory remains.
 const restart = async () => { await routing.dispose(); routing = await ctx.plugin(plugin, { home, jevBase: jev.base, jevTimeoutMs: 300 }); await expect.poll(() => routes.size).toBe(9) }
 const toast = (on: boolean) => { const dir = join(home, 'plugins/dsh-auto-model-routing'); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'config.json'), JSON.stringify({ decisionToast: on })) }
 return { ctx, jev, calls, agent, selection, invoke, routes, run, home, toast, selections, restart, configure, holdCredentials, createAgent, setMode: (mode: string) => invoke('setMode', { sessionId: agent!.id, mode }) }
}

export const lastAssistantId = (h: { agent: { session: { deriveMessages(): readonly { role: string; id: string }[] } } }) => h.agent.session.deriveMessages().findLast(m => m.role === 'assistant')!.id
export const depth = (choice: string, extra: Record<string, unknown> = {}) => (_req: unknown, res: { writeHead(status: number, headers: Record<string, string>): void; end(body: string): void }) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ answers: { depth: { choice, ...extra } } })) }
