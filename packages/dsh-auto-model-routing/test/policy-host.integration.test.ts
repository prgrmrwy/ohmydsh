import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import Llm, { LlmAdapter, ReasoningEffortId, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import * as Plugin from '../src/index.js'
import { fakeJev, json } from './fake-jev.js'
import { PolicyStore } from '../src/policy-store.js'
import { BUILTIN_STRATEGIES, createRegistry, type FamilyStrategy } from '../src/strategies/index.js'
// Test the installed SDK's real fold, not a local reimplementation of picker semantics.
import { callTool, closePolicyHarness, harness } from './policy-harness.js'
import { existsSync } from 'node:fs'
afterEach(closePolicyHarness)
it('child decision persists separate confidences and actual application without task text',async()=>{
 const h=await harness('dsh-magpie-connect')
 h.jev.set(json(200,{answers:{capability:{choice:'bounded',confidence:.71,probabilities:{bounded:.8,analytical:.2}},depth:{choice:'baseline',confidence:.94}}}))
 await h.invoke()
 const child=h.handles[1]!.agent
 const record=h.store.get(child.id)
 expect(record?.decision).toMatchObject({capability:'bounded',depth:'baseline',confidence:.94,capabilityConfidence:.71,decisionProvider:'openrouter',status:'applied',model:'claude/claude-haiku-5-5'})
 expect(JSON.stringify(record)).not.toContain('mechanical transformation')
 await h.restart();expect(h.store.get(child.id)?.decision?.capabilityConfidence).toBe(.71)
})
it.each(['dsh-magpie-connect','dsh-magpie-connector'] as const)('spec Scenario "新旧 Magpie 子实例保持精确身份并恢复" (%s)',async(provider)=>{
 const h=await harness(provider)
 expect((await h.invoke()).isError).not.toBe(true)
 const child=h.handles[1]!.agent
 expect(h.store.get(child.id)).toMatchObject({status:'applied',family:'claude',route:{provider,model:'claude/claude-haiku-5-5',reasoningEffort:'medium'}})
 await h.restart();h.modes.set(h.parent.id,{mode:'MANUAL'})
 await h.run(child,'later task')
 expect(h.calls.at(-1)).toMatchObject({model:'claude/claude-haiku-5-5',reasoningEffort:'medium'})
 expect(h.jev.bodies).toHaveLength(1)
})
it.each(['dsh-magpie-connect','dsh-magpie-connector'] as const)('%s main keeps transport and model unchanged',async(provider)=>{
 const h=await harness(provider)
 h.jev.set(json(200,{answers:{depth:{choice:'higher'}}}))
 await h.run(h.parent,'main task')
 expect(h.calls.at(-1)).toMatchObject({provider,model:'claude/claude-opus-5-5',reasoningEffort:'high'})
 expect(h.parent.session.requestHeader()?.config).toMatchObject({provider,model:'claude/claude-opus-5-5',reasoningEffort:'high'})
})
it.each([false,'dsh-magpie-connect','dsh-magpie-connector'] as const)('spec Scenario "同次主请求同步官方 effort 与 defaults" (%s)',async(provider)=>{
 const h=await harness(provider,true)
 h.jev.set(json(200,{answers:{depth:{choice:'higher'}}}))
 await h.run(h.parent,'Main task with an explicit medium pick')
 const route={provider:provider||'claude',model:provider?'claude/claude-opus-5-5':'claude-opus-5-5',reasoningEffort:'high'}
 expect(h.calls).toHaveLength(1)
 expect(h.calls[0]).toMatchObject(route)
 expect(h.parent.session.requestHeader()?.config).toMatchObject(route)
 expect(h.selections).toEqual([{sessionId:h.parent.id,...route}])
 expect(h.defaults).toEqual([route])
 expect(h.timeline).toEqual(['defaults','selected','adapter'])
 expect(h.ctx.sessionProjections.snapshot(h.parent.session,['modelSelection']).values.modelSelection).toEqual({lastUsed:route,next:route})
 await h.run(h.parent,'Same effort in the next AUTO turn')
 expect(h.calls).toHaveLength(2)
 expect(h.selections).toHaveLength(1)
 h.modes.set(h.parent.id,{mode:'MANUAL'})
 await h.run(h.parent,'MANUAL keeps the official high selection')
 expect(h.calls.at(-1)).toMatchObject(route)
 expect(h.selections).toHaveLength(1)
})
it.each([true,'missing'] as const)('spec Scenario "同步失败不丢本次请求" (%s)',async(selectFails)=>{
 const h=await harness(false,true,'claude',selectFails)
 h.jev.set(json(200,{answers:{depth:{choice:'higher'}}}))
 await h.run(h.parent,'Keep one consistent effort if synchronization cannot complete')
 expect(h.calls).toHaveLength(1)
 expect(h.calls[0]).toMatchObject({provider:'claude',model:'claude-opus-5-5',reasoningEffort:'medium'})
 expect(h.parent.session.requestHeader()?.config.reasoningEffort).toBe('medium')
 expect(h.selections).toHaveLength(selectFails === 'missing' ? 0 : 1)
 expect(h.defaults).toEqual([])
 expect(h.warnings).toHaveBeenCalledWith(expect.stringContaining('could not sync the model selection'))
 expect(h.modes.get(h.parent.id)?.mode).toBe('AUTO')
})
it('spec Scenario "手动与子请求不污染默认"',async()=>{
 const h=await harness(false,true)
 await h.run(h.parent,'Baseline uses the existing medium choice')
 h.modes.set(h.parent.id,{mode:'MANUAL'})
 await h.run(h.parent,'Manual request')
 expect(h.calls.map(c=>c.reasoningEffort)).toEqual(['medium','medium'])
 expect(h.selections).toEqual([]);expect(h.defaults).toEqual([])
})
it.each([
 ['lower', 'medium'], ['baseline', 'high'], ['higher', 'xhigh'],
] as const)('Sol main request applies %s as %s', async (depth, effort) => {
 const h = await harness(false, false, 'codex')
 h.jev.set(json(200, { answers: { capability: { choice: 'bounded' }, depth: { choice: depth } } }))
 await h.run(h.parent, 'GPT main task')
 expect(h.calls.at(-1)).toMatchObject({ provider: 'codex', model: 'gpt-6.1-sol', reasoningEffort: effort })
})
it.each(['dsh-magpie-connect','dsh-magpie-connector'] as const)('spec Scenario "Magpie 自动子路由" (%s)',async(provider)=>{
 const h=await harness(provider,true,'codex')
 h.jev.set(json(200,{answers:{capability:{choice:'bounded'},depth:{choice:'higher'}}}))
 await h.run(h.parent,'GPT main task')
 expect(h.calls.at(-1)).toMatchObject({provider,model:'codex/gpt-6.1-sol',reasoningEffort:'xhigh'})
 expect((await h.invoke()).isError).not.toBe(true)
 const child=h.handles[1]!.agent
 expect(h.store.get(child.id)).toMatchObject({status:'applied',family:'codex',route:{provider,model:'codex/gpt-6-luna',reasoningEffort:'xhigh'}})
 await h.restart();h.modes.set(h.parent.id,{mode:'MANUAL'})
 await h.run(child,'Restore GPT child')
 expect(h.calls.at(-1)).toMatchObject({provider,model:'codex/gpt-6-luna',reasoningEffort:'xhigh'})
 expect(h.selections).toEqual([{sessionId:h.parent.id,provider,model:'codex/gpt-6.1-sol',reasoningEffort:'xhigh'}])
 expect(h.defaults).toEqual([{provider,model:'codex/gpt-6.1-sol',reasoningEffort:'xhigh'}])
 expect(h.jev.bodies).toHaveLength(2)
})
it('binds concurrent tool-created identities, records actual requests, and restores plugin decisions', async () => {
  const h = await harness()
  const results = await Promise.all([h.invoke(),h.invoke({ model: 'claude-sonnet-5-5', reasoning_effort: 'high' })])
  expect(results.every(r => !r.isError)).toBe(true)
  const records = h.handles.slice(1).map(c => h.store.get(c.agent.id)!)
  expect(records).toHaveLength(2)
  expect(records.map(r => r.status)).toEqual(['applied','applied'])
  expect(records.map(r => r.route?.model).sort()).toEqual(['claude-haiku-5-5','claude-sonnet-5-5'])
  expect(h.jev.bodies).toHaveLength(1)
  await h.restart()
  h.modes.set(h.parent.id,{ mode: 'MANUAL' })
  const child = h.handles[1]!.agent
  await h.run(child,'New unrelated work must not reselect')
  expect(h.calls.at(-1)?.model).toBe(h.store.get(child.id)?.route?.model)
  expect(h.jev.bodies).toHaveLength(1)
})
it('spec Scenario "MANUAL 时创建的子会话在切到 AUTO 后仍放行"', async () => {
  const h = await harness(); h.modes.set(h.parent.id,{ mode: 'MANUAL' })
  await h.invoke()
  const child = h.handles[1]!.agent
  expect(h.jev.bodies).toHaveLength(0)
  expect(h.store.get(child.id)).toBeUndefined()
  h.modes.set(h.parent.id,{ mode: 'AUTO' })
  const requests = h.calls.length
  await h.run(child, 'Later work after switching the root to AUTO')
  expect(h.calls).toHaveLength(requests + 1)
  expect(h.calls.at(-1)).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' })
  expect(h.jev.bodies).toHaveLength(0); expect(h.store.get(child.id)).toBeUndefined(); expect(h.store.wasBound(child.id)).toBe(false)
})
it('spec Scenario "子会话不走主会话判断"', async () => {
  const h = await harness()
  h.ctx.on('agent/pre-step',async(payload,next)=>{
    const decision=await next()
    if(payload.agent.session.header.origin!=='subagent'||decision.kind!=='enter')return decision
    return {...decision,messages:[createUserMessage({source:{kind:'runtime-context'} as never,content:[{type:'text',text:'PRIVATE_RUNTIME_CONTEXT '.repeat(600)}]}),...decision.messages]}
  })
  await h.invoke()
  const body=h.jev.bodies[0] as {state:string}
  expect(body.state).toContain('Apply the exact supplied mechanical transformation')
  expect(body.state).not.toContain('PRIVATE_RUNTIME_CONTEXT')
})
it('spec Scenario "AUTO 不改主 provider/model"', async () => {
  const h = await harness()
  h.jev.set(json(200,{ answers: { depth: { choice: 'higher' } } }))
  await h.run(h.parent,'Reason carefully about the constraint conflict')
  expect(h.calls.at(-1)).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5', reasoningEffort: 'high' })
  expect((h.jev.bodies[0] as { questions: unknown }).questions).not.toHaveProperty('capability')
})
it('spec Scenario "异步解析期间切 MANUAL 不覆盖主请求"', async () => {
  const h=await harness()
  const resolve=h.ctx.llm.resolveModelInfo.bind(h.ctx.llm)
  h.ctx.llm.resolveModelInfo=async(...args)=>{const info=await resolve(...args);h.modes.set(h.parent.id,{mode:'MANUAL'});return info}
  h.jev.set(json(200,{answers:{depth:{choice:'higher'}}}))
  await h.run(h.parent,'Task with asynchronous model lookup')
  expect(h.calls.at(-1)?.reasoningEffort).toBe('medium')
  expect(h.selections).toEqual([]);expect(h.defaults).toEqual([])
})
it('missing routed-child record fails closed in MANUAL and legacy, without rejudging', async () => {
  const h=await harness();await h.invoke()
  const child=h.handles[1]!.agent
  const directory=join(h.home,'state/auto-model-routing/policy-v2')
  const file=join(directory,readdirSync(directory).find(name=>name.endsWith('.json'))!)
  // Exact observed file in this test-owned temporary directory.
  expect(file.startsWith(directory+'/')).toBe(true);unlinkSync(file)
  await h.restart();h.modes.set(h.parent.id,{mode:'MANUAL'})
  const before=h.calls.length
  await h.run(child,'Resume without route record')
  expect(h.calls).toHaveLength(before)
  expect(h.jev.bodies).toHaveLength(1)
})
it('missing context falls back to DSH defaults without changing root AUTO', async () => {
  const h = await harness()
  h.jev.set(json(200,{ answers: { capability: { choice: 'insufficient_context' }, depth: { choice: 'baseline' } } }))
  await h.invoke()
  const child = h.handles[1]!.agent
  expect(h.calls.filter(c => c.sessionId === child.id)).toHaveLength(1)
  expect(h.store.get(child.id)).toMatchObject({ status: 'unsupported', reason: 'needs-context' })
  expect(h.store.get(child.id)?.route).toBeUndefined()
  expect(h.modes.get(h.parent.id)?.mode).toBe('AUTO')
})
it('spec Scenario "子任务 Jev 失败不改写"', async () => {
  const h = await harness(); h.jev.set(json(402,{}))
  await h.invoke()
  const child = h.handles[1]!.agent
  expect(h.store.get(child.id)).toMatchObject({ status: 'unsupported', reason: 'jev-insufficient-credits' })
  expect(h.calls.filter(c => c.sessionId === child.id)).toHaveLength(1)
  expect(h.modes.get(h.parent.id)?.mode).toBe('AUTO'); expect(h.modes.get(h.parent.id)?.disabled).toBeUndefined()
  h.jev.set(json(200,{ answers: { capability: { choice: 'bounded' }, depth: { choice: 'baseline' } } }))
  await h.run(child,'Try again without a new resource decision')
  expect(h.jev.bodies).toHaveLength(1)
})
it.each([false,'dsh-magpie-connect','dsh-magpie-connector'] as const)('spec Scenario "更新全局目录不能扩大父 captured allowlist" (%s)', async (magpie) => {
  const h = await harness(magpie)
  ;(h.parent.session.append as unknown as (type:string,data:unknown)=>unknown)('subagent/model-selection-policy',{ allowedModels: [{provider:magpie||'claude',model:magpie?'claude/claude-opus-5-5':'claude-opus-5-5'}] })
  await h.invoke()
  const child = h.handles[1]!.agent
  // The slot outside the captured allowlist is never selected.
  expect(h.calls.filter(c=>c.sessionId===child.id).some(c=>/haiku/.test(c.model))).toBe(false)
  expect(h.store.get(child.id)?.route?.model ?? '').not.toMatch(/haiku/)
})
it('actual request mismatch is recorded as failed rather than applied', async () => {
  const h = await harness()
  // 0.2.2 rejects an `agent/request` result that differs from the step's pinned selection, so the only way for the request to
  // deviate from the route is a listener editing the child's pinned selection after the plugin's pre-step.
  h.ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (payload.agent.session.header.origin === 'subagent' && decision.kind === 'enter') (payload.modelSelection as { model: string }).model = 'claude-opus-5-5'
    return decision
  }, { prepend: true })
  await h.invoke().catch(() => undefined)
  expect(h.store.get(h.handles[1]!.agent.id)?.status).toBe('failed')
  expect(h.calls.filter(c => c.sessionId === h.handles[1]!.agent.id)).toHaveLength(0)
})
it('spec Scenario "fork 子会话与父会话一致"', async () => {
  const h = await harness(); let ran = false
  h.ctx.tools.register(defineTool({ name: 'subagent_fork', description: 'offline fork boundary', parameters: {}, output: { schema: { type: 'object', additionalProperties: false, properties: {} }, render: () => [] }, execute: async () => { ran = true; return {} } }))
  const result = await callTool(h.ctx, h.parent, 'subagent_fork')
  expect(result.isError).not.toBe(true); expect(ran).toBe(true); expect(h.jev.bodies).toHaveLength(0)
})
it('spec Scenario "不支持模型的请求不再导致整轮失败"', async () => {
  const h = await harness(false, false, 'claude', false, { provider: 'opencode-go', model: 'deepseek-v4.1-flash', efforts: ['low','high','max'], defaultEffort: 'max' })
  h.modes.set(h.parent.id, { mode: 'MANUAL' })
  await h.run(h.parent, 'manual baseline on an unsupported main model')
  const baseline = h.calls.at(-1)!
  h.modes.set(h.parent.id, { mode: 'AUTO' })
  await h.run(h.parent, 'AUTO must not touch an unsupported main model')
  const attempt = h.calls.at(-1)!
  expect({ provider: attempt.provider, model: attempt.model, reasoningEffort: attempt.reasoningEffort })
    .toEqual({ provider: baseline.provider, model: baseline.model, reasoningEffort: baseline.reasoningEffort })
  expect(attempt.provider).toBe('opencode-go')
  expect(attempt.model).toBe('deepseek-v4.1-flash')
  expect(h.jev.bodies).toHaveLength(0)
  expect(h.modes.get(h.parent.id)?.mode).toBe('MANUAL')
  const ends = h.parent.session.snapshotEvents().filter(event => event.type === 'turn/end')
  expect((ends.at(-1)!.data as { reason: { kind: string } }).reason.kind).toBe('completed')
})
it('spec Scenario "支持范围内映射不可得不阻断请求"', async () => {
  const h = await harness(false, false, 'claude', false, { efforts: ['max'], defaultEffort: 'max' })
  h.jev.set(json(200,{ answers: { depth: { choice: 'higher' } } }))
  h.modes.set(h.parent.id, { mode: 'MANUAL' })
  await h.run(h.parent, 'manual baseline with only max available')
  const baseline = h.calls.at(-1)!
  h.modes.set(h.parent.id, { mode: 'AUTO' })
  await h.run(h.parent, 'AUTO cannot map this supported model')
  const attempt = h.calls.at(-1)!
  expect({ provider: attempt.provider, model: attempt.model, reasoningEffort: attempt.reasoningEffort })
    .toEqual({ provider: baseline.provider, model: baseline.model, reasoningEffort: baseline.reasoningEffort })
  expect(h.selections).toHaveLength(0)
  expect(h.modes.get(h.parent.id)).toMatchObject({ mode: 'AUTO' })
  expect(h.modes.get(h.parent.id)?.disabled).toBeUndefined()
  const ends = h.parent.session.snapshotEvents().filter(event => event.type === 'turn/end')
  expect((ends.at(-1)!.data as { reason: { kind: string } }).reason.kind).toBe('completed')
})
it('spec Scenario "切回受支持模型后恢复可切换"', async () => {
  const h = await harness()
  h.pickMain('opencode-go', 'deepseek-v4.1-flash')
  expect(await h.callEndpoint('state', { sessionId: h.parent.id })).toMatchObject({
    mode: 'MANUAL',
    autoSupport: { supported: false, provider: 'opencode-go', model: 'deepseek-v4.1-flash' },
  })
  expect(await h.callEndpoint('setMode', { sessionId: h.parent.id, mode: 'AUTO' })).toMatchObject({ mode: 'MANUAL', autoSupport: { supported: false } })
  h.pickMain('claude', 'claude-opus-5-5')
  const supported = await h.callEndpoint('state', { sessionId: h.parent.id })
  expect(supported).toMatchObject({ autoSupport: { supported: true, provider: 'claude', model: 'claude-opus-5-5' } })
  expect(supported.mode).toBe('MANUAL')
  expect(await h.callEndpoint('setMode', { sessionId: h.parent.id, mode: 'AUTO' })).toMatchObject({ mode: 'AUTO', autoSupport: { supported: true } })
})

const deepseek: FamilyStrategy = { id: 'deepseek', label: 'DeepSeek', modelPrefixes: ['deepseek-'], effortStarts: { 'deepseek-v5': 'medium' }, childModels: { bounded: 'deepseek-v5', analytical: 'deepseek-v5', frontier: 'deepseek-v5' } }
it('spec Scenario "新增家族只需新增策略"', async () => {
 const strategies = [...BUILTIN_STRATEGIES, deepseek]
 expect(() => createRegistry(strategies)).not.toThrow()
 const h = await harness(false, false, 'deepseek', false, {}, strategies)
 expect((await h.callEndpoint('state', { sessionId: h.parent.id })).autoSupport).toMatchObject({ supported: true })
 h.jev.set(json(200, { answers: { depth: { choice: 'higher' } } }))
 await h.run(h.parent, 'main task')
 expect(h.calls.at(-1)).toMatchObject({ provider: 'opencode-go', model: 'deepseek-v5', reasoningEffort: 'high' })
 h.jev.set(json(200, { answers: { capability: { choice: 'bounded' }, depth: { choice: 'baseline' } } }))
 expect((await h.invoke()).isError).not.toBe(true)
 const child = h.handles.at(-1)!.agent
 expect(h.store.get(child.id)).toMatchObject({ status: 'applied', family: 'deepseek', route: { provider: 'opencode-go', model: 'deepseek-v5', reasoningEffort: 'medium' } })
 const judged = h.jev.bodies.length
 await h.restart()
 await h.run(child, 'later message')
 expect(h.calls.at(-1)).toMatchObject({ provider: 'opencode-go', model: 'deepseek-v5', reasoningEffort: 'medium' })
 expect(h.jev.bodies).toHaveLength(judged)
 // No provider registry: the preview tool takes any provider and has no family parameter.
 expect(JSON.stringify((h.tools().get('route_subagent') as unknown as { parameters: unknown }).parameters)).not.toContain('family')
})
it('spec Scenario "记录中的家族已不在注册表"', async () => {
 const h = await harness(false, false, 'deepseek', false, {}, [...BUILTIN_STRATEGIES, deepseek])
 h.jev.set(json(200, { answers: { capability: { choice: 'bounded' }, depth: { choice: 'baseline' } } }))
 expect((await h.invoke()).isError).not.toBe(true)
 const child = h.handles.at(-1)!.agent
 const judged = h.jev.bodies.length, requests = h.calls.length
 await h.restart(BUILTIN_STRATEGIES)
 await h.run(child, 'later message')
 expect(h.calls).toHaveLength(requests)
 expect(h.jev.bodies).toHaveLength(judged)
})
const VERSION_KEYS = ['policy', 'policyVersion', 'mappingVersion', 'rubricVersion', 'pluginVersion', 'schema', 'version']
/** Every key at any depth of a JSON value. */
const keysOf = (value: unknown): string[] => Array.isArray(value) ? value.flatMap(keysOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [k, ...keysOf(v)]) : []
const noVersionKeys = (label: string, value: unknown) => { for (const key of VERSION_KEYS) expect(keysOf(value), `${label}: ${key}`).not.toContain(key) }
it('spec Scenario "新写入不含版本字段"', async () => {
 const h = await harness(); h.setAnswer('reply')
 const ledger = join(h.home, 'state/auto-model-routing/allocation-feedback.jsonl')
 const before = (() => { try { return readFileSync(ledger, 'utf8') } catch { return '' } })()
 await h.run(h.parent, 'main task')
 const reply = h.parent.session.deriveMessages().findLast(m => m.role === 'assistant')!.id
 expect((await h.invoke()).isError).not.toBe(true)
 const child = h.handles.at(-1)!.agent
 noVersionKeys('state', await h.callEndpoint('state', { sessionId: h.parent.id }))
 const label = await h.callEndpoint('label', { sessionId: h.parent.id, messageId: reply })
 expect(label).toHaveProperty('depth')
 noVersionKeys('label', label)
 const preview = await callTool(h.ctx, h.parent, 'route_subagent', { task: 'x', provider: 'claude' })
 noVersionKeys('route_subagent', preview)
 const dir = join(h.home, 'state/auto-model-routing/policy-v2')
 const record = readdirSync(dir).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(dir, f), 'utf8')))
 expect(record.length).toBeGreaterThan(0)
 noVersionKeys('child record', record)
 await h.callEndpoint('label', { sessionId: h.parent.id, messageId: reply, feedback: 'too-high' })
 await h.callEndpoint('label', { sessionId: h.parent.id, messageId: reply, feedback: null })
 await h.callEndpoint('observe', { sessionId: h.parent.id, messageId: reply })
 await h.callEndpoint('setMode', { sessionId: h.parent.id, mode: 'MANUAL' })
 const added = readFileSync(ledger, 'utf8').slice(before.length).trim().split('\n').map(l => JSON.parse(l))
 expect(added.map(r => r.type ?? 'binding')).toEqual(expect.arrayContaining(['binding', 'feedback', 'fact']))
 expect(added.filter(r => r.type === 'fact').map(r => r.fact).sort()).toEqual(['exposed', 'manual-switch'])
 noVersionKeys('ledger rows', added)
 expect(added.find(r => !r.type).snapshot).toMatchObject({ strategy: 'claude' })
 const { buildReport } = await import('../src/usage-report.js')
 noVersionKeys('usage report', buildReport(h.home))
 void child
})
const legacyRecord = (childId: string, parentId: string, extra: Record<string, unknown> = {}) => ({ version: 1, childId, parentId, rootId: parentId, policyVersion: 'policy-v2-0000aaaa', mappingVersion: 'capability-slots-1', status: 'applied', path: 'ordinary', family: 'claude', explicit: { provider: 'claude' }, route: { provider: 'claude', model: 'claude-haiku-5-5', reasoningEffort: 'medium' }, actual: { provider: 'claude', model: 'claude-haiku-5-5', reasoningEffort: 'medium' }, ...extra })
const childFile = (home: string, id: string) => join(home, 'state/auto-model-routing/policy-v2', `${createHash('sha256').update(id).digest('hex')}.json`)
async function legacyChild(h: Awaited<ReturnType<typeof harness>>, id: string, record: object | undefined, marker: string | undefined = id) {
 const dir = join(h.home, 'state/auto-model-routing/policy-v2'); mkdirSync(dir, { recursive: true })
 if (record) writeFileSync(childFile(h.home, id), JSON.stringify(record))
 if (marker !== undefined) writeFileSync(`${childFile(h.home, id)}.bound`, marker)
 const child = await h.ctx.agents.create({ sessionId: SessionId(id), meta: { origin: 'subagent', parentSession: h.parent.id }, agentOptions: { provider: 'claude', model: 'claude-opus-5-5' } })
 h.handles.push(child)
 // 0.2.2: a recorded route is restored on resume (`agent/created`, source resume); the test child stands in for a resumed one.
 await h.ctx.serial('agent/created', { agent: child.agent, source: 'resume' })
 return child.agent
}
it('spec Scenario "旧子会话记录恢复不比较版本"', async () => {
 const h = await harness()
 await h.restart()
 const child = await legacyChild(h, 'old-child', legacyRecord('old-child', h.parent.id))
 const judged = h.jev.bodies.length, requests = h.calls.length
 await h.run(child, 'next request')
 expect(h.calls).toHaveLength(requests + 1)
 expect(h.calls.at(-1)).toMatchObject({ provider: 'claude', model: 'claude-haiku-5-5', reasoningEffort: 'medium' })
 expect(h.jev.bodies).toHaveLength(judged)
 const rewritten = JSON.parse(readFileSync(childFile(h.home, 'old-child'), 'utf8'))
 for (const key of ['version', 'policyVersion', 'mappingVersion']) expect(rewritten).not.toHaveProperty(key)
 expect(rewritten.route).toEqual({ provider: 'claude', model: 'claude-haiku-5-5', reasoningEffort: 'medium' })
})
it('spec Scenario "决策记录只容忍已知的历史键"', async () => {
 const h = await harness()
 const ok = await legacyChild(h, 'c-ok', legacyRecord('c-ok', h.parent.id))
 const bad = [
  await legacyChild(h, 'c-task', legacyRecord('c-task', h.parent.id, { task: 'raw task text' })),
  await legacyChild(h, 'c-rout', legacyRecord('c-rout', h.parent.id, { rout: {} })),
  await legacyChild(h, 'c-v2', legacyRecord('c-v2', h.parent.id, { version: 2 })),
  await legacyChild(h, 'c-id', legacyRecord('someone-else', h.parent.id)),
 ]
 await h.run(ok, 'restore')
 expect(h.calls.at(-1)).toMatchObject({ model: 'claude-haiku-5-5', reasoningEffort: 'medium' })
 const judged = h.jev.bodies.length, requests = h.calls.length
 for (const agent of bad) {
  await h.run(agent, 'restore')
 }
 expect(h.calls).toHaveLength(requests)
 expect(h.jev.bodies).toHaveLength(judged)
 for (const id of ['c-task', 'c-rout', 'c-v2', 'c-id']) expect(() => h.store.get(id), id).toThrow('无法恢复')
 const { task: _, ...valid } = legacyRecord('c-write', h.parent.id, { task: 'x' }) as Record<string, unknown>
 const { version: _v, policyVersion: _p, mappingVersion: _m, ...canonical } = valid
 expect(() => h.store.set({ ...canonical, task: 'raw' } as never)).toThrow()
 expect(() => h.store.set(valid as never)).toThrow()
 expect(() => h.store.set(canonical as never)).not.toThrow()
})
it('spec Scenario "绑定标记存在但记录缺失或损坏"', async () => {
 const h = await harness()
 const missing = await legacyChild(h, 'c-missing', undefined)
 const mismatched = await legacyChild(h, 'c-marker', legacyRecord('c-marker', h.parent.id), 'other-id')
 const judged = h.jev.bodies.length, requests = h.calls.length
 await h.run(missing, 'restore'); await h.run(mismatched, 'restore')
 expect(h.calls).toHaveLength(requests)
 expect(h.jev.bodies).toHaveLength(judged)
})
it('spec Scenario "主决策在请求前后的状态"', async () => {
 const h = await harness(false, false, 'claude', false, { efforts: ['max'], defaultEffort: 'max' })
 h.jev.set(json(200, { answers: { depth: { choice: 'higher' } } }))
 const states: unknown[] = []
 const original = h.parent.model.current()
 // Prepended: this listener runs outermost, so it reads the state after the plugin's pre-step finished (judged and applied).
 h.ctx.on('agent/pre-step', async (payload, next) => { const decision = await next(); if (payload.agent === h.parent && payload.step === 1) states.push(await h.callEndpoint('state', { sessionId: h.parent.id })); return decision }, { prepend: true })
 await h.run(h.parent, 'only max is available')
 // 0.2.2: effort is computed in the pre-step, so the unsupported outcome is already visible once pre-step completes.
 expect(states[0]).toMatchObject({ reason: 'no-effort-support', decision: { source: 'main', tier: 'higher', depth: 'higher', status: 'unsupported' } })
 expect(await h.callEndpoint('state', { sessionId: h.parent.id })).toMatchObject({ reason: 'no-effort-support', decision: { source: 'main', tier: 'higher', depth: 'higher', status: 'unsupported' } })
 // The request is the step's original official selection, untouched; no sync, no default saved; one judgement; still AUTO.
 expect(h.calls).toHaveLength(1)
 expect(h.calls[0]).toMatchObject({ provider: original!.provider, model: original!.model })
 // The official selection carries no effort (adapter default `max`): the request is that selection, not a rewrite.
 expect(original!.reasoningEffort).toBeUndefined(); expect(h.calls[0]!.reasoningEffort).toBe('max')
 expect(h.selections).toHaveLength(0); expect(h.defaults).toHaveLength(0)
 expect(h.jev.bodies).toHaveLength(1)
 expect(h.modes.get(h.parent.id)?.mode).toBe('AUTO'); expect(h.modes.get(h.parent.id)?.disabled).toBeUndefined()
})
it('spec Scenario "完全显式的子任务决策可见"', async () => {
 const h = await harness()
 expect((await h.invoke({ model: 'claude-sonnet-5-5', reasoning_effort: 'low' })).isError).not.toBe(true)
 expect(h.jev.bodies).toHaveLength(0)
 expect((await h.callEndpoint('state', { sessionId: h.parent.id })).decision).toMatchObject({ source: 'subagent', decisionProvider: 'explicit', decisionModel: '未调用', ms: 0, status: 'applied' })
})
it('spec Scenario "切换到不支持的主模型自动锁定"', async () => {
 const h = await harness(false, false, 'claude', false, { provider: 'opencode-go', model: 'deepseek-v4.1-flash', efforts: ['low', 'high', 'max'], defaultEffort: 'max' })
 h.modes.set(h.parent.id, { mode: 'MANUAL' })
 await h.run(h.parent, 'manual baseline')
 const official = h.calls.at(-1)!
 h.modes.set(h.parent.id, { mode: 'AUTO' })
 expect(await h.callEndpoint('state', { sessionId: h.parent.id })).toMatchObject({ mode: 'MANUAL', autoSupport: { supported: false, provider: 'opencode-go', model: 'deepseek-v4.1-flash' } })
 expect(h.modes.get(h.parent.id)?.mode).toBe('MANUAL')
 h.modes.set(h.parent.id, { mode: 'AUTO' })
 await h.run(h.parent, 'next turn')
 expect(h.jev.bodies).toHaveLength(0)
 expect(h.modes.get(h.parent.id)?.mode).toBe('MANUAL')
 const attempt = h.calls.at(-1)!
 expect({ provider: attempt.provider, model: attempt.model, reasoningEffort: attempt.reasoningEffort }).toEqual({ provider: official.provider, model: official.model, reasoningEffort: official.reasoningEffort })
})
it('spec Scenario "插件直接创建的子会话原样放行"', async () => {
 const h = await harness()
 const judged = h.jev.bodies.length
 // Pet locus style: created by Host code, outside any official tool window.
 const child = await h.ctx.agents.create({ sessionId: SessionId('plugin-child'), meta: { origin: 'subagent', parentSession: h.parent.id }, agentOptions: { provider: 'claude', model: 'claude-opus-5-5' } }); h.handles.push(child)
 await h.run(child.agent, 'Locus first turn')
 expect(h.calls.filter(c => c.sessionId === child.agent.id)).toHaveLength(1)
 expect(h.calls.at(-1)).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' })
 expect(h.jev.bodies).toHaveLength(judged)
 expect(h.store.get(child.agent.id)).toBeUndefined(); expect(h.store.wasBound(child.agent.id)).toBe(false)
 expect(await h.callEndpoint('childRouting', { sessionId: child.agent.id })).toMatchObject({ status: 'unsupported' })
})
it('spec Scenario "父模型不在允许列表时不改写" (traex parent)', async () => {
 const h = await harness(false, false, 'codex', false, { provider: 'traex', model: 'GPT-5.6-Sol', efforts: ['low','medium','high','xhigh'], defaultEffort: 'medium' })
 h.jev.set(json(200, { answers: { capability: { choice: 'bounded' }, depth: { choice: 'higher' } } }))
 const result = await h.invoke()
 expect(result.isError).not.toBe(true)
 const child = h.handles.at(-1)!.agent
 expect(h.store.get(child.id)).toMatchObject({ status: 'unsupported', reason: 'no-usable-route', explicit: { provider: 'traex' }, family: 'codex', parentSelection: { provider: 'traex', model: 'GPT-5.6-Sol' } })
 const state = await h.callEndpoint('state', { sessionId: h.parent.id })
 expect(state.childNotice).toMatchObject({ childId: child.id, reason: 'no-usable-route' })
 expect(h.warnings.mock.calls.some(([m]) => String(m).includes(child.id))).toBe(true)
})
it('spec Scenario "子会话状态返回不适用" and scopeNote', async () => {
 const h = await harness()
 await h.invoke()
 const child = h.handles[1]!.agent
 expect(await h.callEndpoint('state', { sessionId: child.id })).toEqual({ applicable: false })
 expect((await h.callEndpoint('childRouting', { sessionId: child.id })).scopeNote).toBe('按官方工具 ALS 上下文、同父与 startup 绑定；不能区分同窗口插件旁支，旁支可能一并受管。')
})

type H = Awaited<ReturnType<typeof harness>>
const pluginChild = async (h: H, id: string) => {
 const child = await h.ctx.agents.create({ sessionId: SessionId(id), meta: { origin: 'subagent', parentSession: h.parent.id }, agentOptions: { provider: 'claude', model: 'claude-opus-5-5' } }); h.handles.push(child)
 await h.run(child.agent, 'Plugin-owned work')
 return child.agent
}
it('the retired spawn_teammate name does not open an AUTO binding window', async () => {
 const h = await harness()
 h.ctx.tools.register(defineTool({ name: 'spawn_teammate', description: 'Unmanaged child', parameters: {}, output: { schema: { type: 'object', additionalProperties: false, properties: {} }, render: () => [] }, execute: async () => { await pluginChild(h, 'unmanaged'); return {} } }))
 expect((await callTool(h.ctx, h.parent, 'spawn_teammate')).isError).not.toBe(true)
 const child = h.handles.at(-1)!.agent
 expect(h.store.wasBound(child.id)).toBe(false)
 expect(h.calls.filter(c => c.sessionId === child.id)).toEqual([expect.objectContaining({ provider: 'claude', model: 'claude-opus-5-5' })])
 expect(h.jev.bodies).toHaveLength(0)
})
const SCOPE_NOTE = '按官方工具 ALS 上下文、同父与 startup 绑定；不能区分同窗口插件旁支，旁支可能一并受管。'
it('spec Scenario "官方工具创建的子会话受管"', async () => {
 const h = await harness()
 await h.invoke()
 const child = h.handles[1]!.agent
 expect(h.store.wasBound(child.id)).toBe(true)
 expect(h.store.get(child.id)).toMatchObject({ status: 'applied', route: { provider: 'claude', model: 'claude-haiku-5-5', reasoningEffort: 'medium' } })
 expect(h.calls.filter(c => c.sessionId === child.id).at(-1)).toMatchObject({ provider: 'claude', model: 'claude-haiku-5-5', reasoningEffort: 'medium' })
})
it('spec Scenario "孙会话以直接父会话为锚"', async () => {
 const h = await harness()
 await h.invoke()
 const child = h.handles[1]!.agent
 expect((await h.invoke({}, undefined, child)).isError).not.toBe(true)
 const grandchild = h.handles.at(-1)!.agent
 expect(h.store.get(grandchild.id)).toMatchObject({ parentId: child.id, rootId: h.parent.id, route: { provider: 'claude' } })
})
it('spec Scenario "创建期间根会话离开 AUTO 则不受管"', async () => {
 const h = await harness()
 h.beforeChildCreate(() => h.modes.set(h.parent.id, { mode: 'MANUAL' }))
 expect((await h.invoke()).isError).not.toBe(true)
 const child = h.handles.at(-1)!.agent
 expect(h.store.get(child.id)).toBeUndefined(); expect(h.store.wasBound(child.id)).toBe(false)
 expect(h.calls.filter(c => c.sessionId === child.id).at(-1)).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' })
 expect(h.jev.bodies).toHaveLength(0)
})
it('spec Scenario "恢复通知不重写已有绑定"', async () => {
 const h = await harness()
 await h.invoke()
 const child = h.handles[1]!.agent
 const bytes = readFileSync(childFile(h.home, child.id), 'utf8')
 const seen: string[] = []
 h.ctx.on('agent/created', ({ source }) => { seen.push(source); return undefined })
 // A resume notification for an existing child arrives inside another official tool window.
 h.beforeChildCreate(() => h.ctx.serial('agent/created', { agent: child, source: 'resume' }))
 await h.invoke()
 expect(seen).toContain('resume')
 expect(readFileSync(childFile(h.home, child.id), 'utf8')).toBe(bytes)
 await h.run(child, 'Next message')
 expect(h.calls.filter(c => c.sessionId === child.id).at(-1)).toMatchObject({ model: 'claude-haiku-5-5', reasoningEffort: 'medium' })
})
it('spec Scenario "工具窗口外创建的插件子会话不被接管"', async () => {
 const h = await harness()
 await h.invoke()
 const judged = h.jev.bodies.length
 const late = await pluginChild(h, 'late-plugin-child')
 expect(h.store.get(late.id)).toBeUndefined(); expect(h.store.wasBound(late.id)).toBe(false)
 expect(h.jev.bodies).toHaveLength(judged)
 expect(h.calls.filter(c => c.sessionId === late.id).at(-1)).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' })
})
it('spec Scenario "同窗口同父插件旁支一并受管且如实说明"', async () => {
 // Fixture limit: the offline harness has no subagents service, so the sibling uses agents.create inside the window.
 const h = await harness()
 let sibling: H['parent'] | undefined
 h.beforeChildCreate(async () => { sibling = await pluginChild(h, 'window-sibling') })
 await h.invoke()
 expect(h.store.wasBound(sibling!.id)).toBe(true)
 expect(h.store.get(sibling!.id)?.status).toBe('applied')
 expect((await h.callEndpoint('childRouting', { sessionId: sibling!.id })).scopeNote).toBe(SCOPE_NOTE)
})
it('spec Scenario "provider 与父配置在绑定边界同步采样"', async () => {
 const h = await harness()
 h.pickMain('claude', 'claude-sonnet-5-5')
 await h.run(h.parent, 'Switch the main model before delegating')
 await h.invoke()
 const inherited = h.store.get(h.handles.at(-1)!.agent.id)!
 expect(inherited.parentSelection).toMatchObject({ provider: 'claude', model: 'claude-sonnet-5-5' })
 expect(inherited.explicit.provider).toBe('claude')
 await h.invoke({ provider: 'X' })
 const explicit = h.store.get(h.handles.at(-1)!.agent.id)!
 expect(explicit.parentSelection).toMatchObject({ provider: 'claude', model: 'claude-sonnet-5-5' })
 expect(explicit.explicit.provider).toBe('X')
})
it('spec Scenario "受管子会话完整性问题仍拒绝"', async () => {
 const h = await harness()
 await h.invoke()
 const child = h.handles[1]!.agent
 const record = JSON.parse(readFileSync(childFile(h.home, child.id), 'utf8'))
 writeFileSync(childFile(h.home, child.id), JSON.stringify({ ...record, parentId: 'other' }))
 const judged = h.jev.bodies.length, requests = h.calls.length
 await h.run(child, 'Restore with a mismatched parent')
 expect(h.calls).toHaveLength(requests); expect(h.jev.bodies).toHaveLength(judged)
})
it('spec Scenario "不改写的记录在重启后不重判"', async () => {
 const h = await harness()
 await h.restart()
 const children = await Promise.all([
  legacyChild(h, 'u-1', legacyRecord('u-1', h.parent.id, { status: 'unsupported', reason: 'no-usable-route', route: undefined, actual: undefined })),
  legacyChild(h, 'n-1', legacyRecord('n-1', h.parent.id, { status: 'needs-context', reason: '请补充', route: undefined, actual: undefined })),
  legacyChild(h, 'f-1', legacyRecord('f-1', h.parent.id, { status: 'failed', reason: 'Jev 失败', route: undefined, actual: undefined })),
 ])
 const judged = h.jev.bodies.length, requests = h.calls.length
 for (const child of children) await h.run(child, 'restore')
 expect(h.calls).toHaveLength(requests + 3); expect(h.jev.bodies).toHaveLength(judged)
 expect(h.calls.slice(-3).every(c => c.model === 'claude-opus-5-5')).toBe(true)
})
it('spec Scenario "冷恢复时初始决策中断"', async () => {
 const h = await harness()
 await h.restart()
 const child = await legacyChild(h, 'r-1', legacyRecord('r-1', h.parent.id, { status: 'recommended', route: undefined, actual: undefined }))
 const judged = h.jev.bodies.length, requests = h.calls.length
 await h.run(child, 'restore')
 expect(h.calls).toHaveLength(requests + 1); expect(h.jev.bodies).toHaveLength(judged)
 expect(h.store.get(child.id)).toMatchObject({ status: 'unsupported', reason: 'interrupted' })
})
it('spec Scenario "已有 route 实时门禁失败仍拒绝"', async () => {
 const h = await harness()
 await h.invoke()
 const child = h.handles[1]!.agent
 const bytes = readFileSync(childFile(h.home, child.id), 'utf8')
 const listModels = h.ctx.llm.listModels.bind(h.ctx.llm)
 const gates: [string, () => unknown, () => unknown][] = [
  ['cap lowered', () => h.configure({ effortCap: 'low' }), () => h.configure()],
  ['catalog unavailable', () => { h.ctx.llm.listModels = async () => { throw new Error('offline') } }, () => { h.ctx.llm.listModels = listModels }],
 ]
 for (const [name, apply, undo] of gates) for (const restart of [false, true]) {
  apply(); if (restart) await h.restart()
  const judged = h.jev.bodies.length, requests = h.calls.length
  await h.run(child, `next request (${name})`)
  expect(h.calls, name).toHaveLength(requests); expect(h.jev.bodies, name).toHaveLength(judged)
  expect(readFileSync(childFile(h.home, child.id), 'utf8'), name).toBe(bytes)
  undo()
 }
})
it.each([[false, 200], [false, 402], [true, 200], [true, 402]] as const)('spec Scenario "子判断期间模式往返使旧结果失效" (roundtrip=%s, Jev %s)', async (roundtrip, status) => {
 const h = await harness()
 h.jev.set((_req, res) => { void (async () => {
  await h.callEndpoint('setMode', { sessionId: h.parent.id, mode: 'MANUAL' })
  if (roundtrip) await h.callEndpoint('setMode', { sessionId: h.parent.id, mode: 'AUTO' })
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(status === 200 ? { answers: { capability: { choice: 'bounded' }, depth: { choice: 'baseline' } } } : {}))
 })() })
 await h.invoke()
 const child = h.handles[1]!.agent
 const record = h.store.get(child.id)!
 expect(record).toMatchObject({ status: 'unsupported', reason: 'mode-changed' }); expect(record.route).toBeUndefined()
 expect(h.calls.filter(c => c.sessionId === child.id).at(-1)?.model).toBe('claude-opus-5-5')
 expect(h.modes.get(h.parent.id)?.disabled).toBeUndefined()
 expect(h.jev.bodies).toHaveLength(1)
 if (roundtrip) {
  const state = await h.callEndpoint('state', { sessionId: h.parent.id })
  expect(state.childNotice?.reason).toBe('mode-changed'); expect(state.decision).toBeUndefined()
 }
})
it('spec Scenario "未路由告警可见且只提示一次"', async () => {
 const h = await harness(); h.jev.set(json(402, {}))
 await h.invoke()
 const child = h.handles[1]!.agent
 const first = await h.callEndpoint('state', { sessionId: h.parent.id }), second = await h.callEndpoint('state', { sessionId: h.parent.id })
 expect(first.childNotice).toMatchObject({ childId: child.id, reason: 'jev-insufficient-credits' })
 expect(second.childNotice.id).toBe(first.childNotice.id)
 expect(first.decisionToast).toBe(true)
 expect(h.warnings.mock.calls.filter(([m]) => String(m).includes(child.id))).toHaveLength(1)
})
it('spec Scenario "告警不泄漏任务文本且开关关闭不弹出"', async () => {
 const h = await harness()
 h.configure({ decisionToast: false }); h.jev.set(json(402, {}))
 await h.invoke({ prompt: 'SECRET_TASK_TEXT do the private thing' })
 const state = await h.callEndpoint('state', { sessionId: h.parent.id })
 expect(state.childNotice?.reason).toBe('jev-insufficient-credits')
 expect(state.decisionToast).toBeUndefined()
 expect(JSON.stringify(state)).not.toContain('SECRET_TASK_TEXT')
 expect(JSON.stringify(h.warnings.mock.calls)).not.toContain('SECRET_TASK_TEXT')
})
it('spec Scenario "带旧 AUTO 状态的子会话不被改写"', async () => {
 const h = await harness()
 await h.invoke()
 const child = h.handles[1]!.agent
 h.modes.set(child.id, { mode: 'AUTO' })
 const before = JSON.stringify(h.modes.get(child.id))
 expect(await h.callEndpoint('state', { sessionId: child.id })).toEqual({ applicable: false })
 expect(await h.callEndpoint('state', { type: 'client-request', rpcId: 'r1', method: 'auto-model-routing.state', payload: { sessionId: child.id } })).toEqual({ type: 'server-response', rpcId: 'r1', result: { ok: true, value: { applicable: false } } })
 expect(JSON.stringify(h.modes.get(child.id))).toBe(before)
})
it('spec Scenario "子失败不换模且可见"', async () => {
 const h = await harness(); h.jev.set(json(402, {}))
 await h.invoke()
 const child = h.handles[1]!.agent
 expect(h.calls.filter(c => c.sessionId === child.id).every(c => c.model === 'claude-opus-5-5')).toBe(true)
 expect(await h.callEndpoint('childRouting', { sessionId: child.id })).toMatchObject({ status: 'unsupported', reason: 'jev-insufficient-credits', scopeNote: SCOPE_NOTE })
})
it('spec Scenario "GPT 主子保持同 transport 及支持的 effort"', async () => {
 const h = await harness('dsh-magpie-connect', false, 'codex')
 await h.invoke()
 const child = h.handles[1]!.agent
 expect(h.store.get(child.id)?.route).toMatchObject({ provider: 'dsh-magpie-connect', model: 'codex/gpt-6-luna' })
 await h.restart()
 await h.run(child, 'Restore GPT child')
 expect(h.calls.at(-1)).toMatchObject({ provider: 'dsh-magpie-connect', model: 'codex/gpt-6-luna', reasoningEffort: h.store.get(child.id)!.route!.reasoningEffort })
})
it('spec Scenario "子任务判断失败不停用根会话"', async () => {
 const h = await harness(); h.jev.set(json(429, {}))
 await h.invoke()
 expect(h.store.get(h.handles[1]!.agent.id)?.status).toBe('unsupported')
 expect(h.modes.get(h.parent.id)).toMatchObject({ mode: 'AUTO' }); expect(h.modes.get(h.parent.id)?.disabled).toBeUndefined()
 h.jev.set(json(200, { answers: { depth: { choice: 'baseline' } } }))
 const judged = h.jev.bodies.length
 await h.run(h.parent, 'The root still judges its own next turn')
 expect(h.jev.bodies.length).toBe(judged + 1)
})
it('spec Scenario "未登记 provider 的 GPT 主会话可以派子任务"', async () => {
 const h = await harness(false, false, 'codex', false, { provider: 'traex', model: 'GPT-5.6-Sol', efforts: ['low','medium','high','xhigh'], defaultEffort: 'medium' })
 expect((await h.invoke()).isError).not.toBe(true)
 const child = h.handles.at(-1)!.agent
 expect(h.store.get(child.id)).toMatchObject({ explicit: { provider: 'traex' }, family: 'codex' })
 expect(h.calls.filter(c => c.sessionId === child.id).at(-1)).toMatchObject({ provider: 'traex', model: 'GPT-5.6-Sol' })
})

// ---- DSH 0.3 child routing on the real chain: official `subagent` tool + SubagentManager + AgentLoop + jsonl persistence.
// Only the model adapter, the Jev server and the official session-controller port are fakes.
const realHarness = (adapter?: Parameters<typeof harness>[6] extends infer E ? (E extends { adapter?: infer A } ? A : never) : never) =>
 harness(false, false, 'claude', false, {}, undefined, { real: true, ...(adapter ? { adapter } : {}) })
type RealHarness = Awaited<ReturnType<typeof realHarness>>
it('reads live and finished official children through HTTP and RPC without waking or writing', async () => {
 let markStarted!: () => void, release!: () => void
 const started = new Promise<void>(resolve => { markStarted = resolve })
 const hold = new Promise<void>(resolve => { release = resolve })
 const h = await harness(false, false, 'claude', false, {}, undefined, { real: true, officialReads: true, adapter: () => (async function* () {
  markStarted()
  await hold
  yield { type: 'finish', reason: { kind: 'stop' } }
 })() })
 const invocation = h.invoke()
 const resolveAgent = vi.spyOn(h.ctx.sessionController, 'resolveAgent')
 const readBoth = async (operation: 'state' | 'childRouting', payload: { sessionId?: unknown }) => {
  const resolves = resolveAgent.mock.calls.length
  const http = await h.endpointResponse(operation, payload)
  const rpc = await h.endpointResponse(operation, { type: 'client-request', rpcId: `${operation}-1`, method: `auto-model-routing.${operation}`, payload })
  if (operation === 'childRouting') expect(resolveAgent).toHaveBeenCalledTimes(resolves)
  return [{ status: http.status, body: await http.json() }, await rpc.json()]
 }
 const signal = new AbortController().signal
 const created = vi.fn()
 const stateBytes = (id: string) => readFileSync(join(h.home, 'state/auto-model-routing/sessions', `${createHash('sha256').update(id).digest('hex')}.json`))
 let live: unknown, liveRouting: unknown, childId: SessionId, childState: Buffer, parentState: Buffer, record: Buffer, marker: Buffer
 try {
  await started
  const child = h.liveChild()!
  childId = child.id
  expect(h.store.get(childId)).toMatchObject({ status: 'applied' })
  h.modes.set(childId, { mode: 'AUTO', previous: 'complex' })
  childState = stateBytes(childId)
  parentState = stateBytes(h.parent.id)
  record = readFileSync(childFile(h.home, childId))
  marker = readFileSync(`${childFile(h.home, childId)}.bound`)
  h.ctx.on('agent/created', ({ agent }) => { created(agent.id); return undefined })
  expect(await h.ctx.sessionController.resolveAgent(childId)).toMatchObject({ error: { code: 'session/agent-busy' } })
  expect((await h.ctx.sessionController.list({}, signal)).items).toContainEqual(expect.objectContaining({ sessionId: childId, parentSessionId: h.parent.id, origin: 'subagent', agentAvailable: true }))
  live = await readBoth('state', { sessionId: childId })
  liveRouting = await readBoth('childRouting', { sessionId: childId })
 } finally { release() }
 expect((await invocation).isError).not.toBe(true)
 await h.settle()
 await h.ctx.subagents.drainDescendants([h.parent])
 expect(h.ctx.agents.get(childId)).toBeUndefined()
 expect(h.ctx.sessions.get(childId)).toBeUndefined()
 expect(await h.ctx.sessionController.resolveAgent(childId)).toMatchObject({ error: { code: 'session/agent-busy' } })
 expect((await h.ctx.sessionController.list({}, signal)).items).toContainEqual(expect.objectContaining({ sessionId: childId, parentSessionId: h.parent.id, origin: 'subagent', agentAvailable: false }))
 const finished = await readBoth('state', { sessionId: childId })
 const finishedRouting = await readBoth('childRouting', { sessionId: childId })
 const orphan = SessionId('stale-auto-record-only')
 const decision = h.store.get(childId)!
 h.store.create({ ...decision, childId: orphan })
 h.store.create({ ...decision, childId: h.parent.id })
 const rejected = { status: 404, body: { error: 'unknown ordinary session' } }
 const rpcRejected = expect.objectContaining({ result: expect.objectContaining({ ok: false }) })
 expect(await readBoth('state', { sessionId: orphan })).toEqual([rejected, rpcRejected])
 const routingRejected = (status: number, message: string) => [
  { status, body: { error: message } },
  { type: 'server-response', rpcId: 'childRouting-1', result: { ok: false, error: { code: 'invalid-request', message, details: { issues: [] } } } },
 ]
 const unknownChild = routingRejected(404, 'unknown child session')
 for (const payload of [{}, { sessionId: '' }, { sessionId: 42 }]) {
  expect(await readBoth('childRouting', payload)).toEqual(routingRejected(400, 'invalid request'))
 }
 for (const sessionId of [orphan, h.parent.id, 'missing-child']) {
  expect(await readBoth('childRouting', { sessionId })).toEqual(unknownChild)
 }
 const list = vi.spyOn(h.ctx.sessionController, 'list').mockRejectedValue(new Error('list unavailable'))
 expect(await readBoth('childRouting', { sessionId: childId })).toEqual(unknownChild)
 expect(list.mock.calls).toEqual([[{}, expect.any(AbortSignal)], [{}, expect.any(AbortSignal)]])
 list.mockRestore()
 h.allows.mockImplementation(({ id }) => id !== childId)
 expect(await readBoth('state', { sessionId: childId })).toEqual([rejected, rpcRejected])
 expect(await readBoth('childRouting', { sessionId: childId })).toEqual(unknownChild)
 const nonOwner = h.ctx.connection.createPeer({ principal: { kind: 'synthetic-guest' } as never })
 expect((await h.endpointResponse('state', { sessionId: childId }, nonOwner)).status).toBe(403)
 expect((await h.endpointResponse('setMode', { sessionId: childId, mode: 'MANUAL' })).status).toBe(404)
 expect(h.ctx.agents.get(childId)).toBeUndefined()
 expect(h.ctx.sessions.get(childId)).toBeUndefined()
 expect(created).not.toHaveBeenCalled()
 expect(h.calls).toHaveLength(1)
 expect(h.jev.bodies).toHaveLength(1)
 expect(h.selections).toEqual([])
 expect(h.defaults).toEqual([])
 expect(stateBytes(childId)).toEqual(childState)
 expect(stateBytes(h.parent.id)).toEqual(parentState)
 expect(readFileSync(childFile(h.home, childId))).toEqual(record)
 expect(readFileSync(`${childFile(h.home, childId)}.bound`)).toEqual(marker)
 const value = { applicable: false }
 const expected = [{ status: 200, body: value }, { type: 'server-response', rpcId: 'state-1', result: { ok: true, value } }]
 expect(live).toEqual(expected)
 expect(finished).toEqual(expected)
 const routing = { ...decision, scopeNote: SCOPE_NOTE }
 const expectedRouting = [{ status: 200, body: routing }, { type: 'server-response', rpcId: 'childRouting-1', result: { ok: true, value: routing } }]
 expect(liveRouting).toEqual(expectedRouting)
 expect(finishedRouting).toEqual(expectedRouting)
})
it('returns unsupported through HTTP and RPC for a visible official subagent without a decision record', async () => {
 const h = await harness(false, false, 'claude', false, {}, undefined, { real: true, officialReads: true })
 const child = await h.ctx.agents.create({ sessionId: SessionId('visible-unmanaged-child'), meta: { origin: 'subagent', parentSession: h.parent.id }, agentOptions: { provider: 'claude', model: 'claude-opus-5-5' } })
 h.handles.push(child)
 const sessionId = child.agent.id
 expect((await h.ctx.sessionController.list({}, new AbortController().signal)).items).toContainEqual(expect.objectContaining({ sessionId, origin: 'subagent' }))
 expect(h.store.get(sessionId)).toBeUndefined()
 const http = await h.endpointResponse('childRouting', { sessionId })
 const rpc = await h.endpointResponse('childRouting', { type: 'client-request', rpcId: 'unmanaged', method: 'auto-model-routing.childRouting', payload: { sessionId } })
 const value = { status: 'unsupported', reason: '没有已绑定的子任务决策' }
 expect(http.status).toBe(200)
 expect(await http.json()).toEqual(value)
 expect(await rpc.json()).toEqual({ type: 'server-response', rpcId: 'unmanaged', result: { ok: true, value } })
 expect(h.store.get(sessionId)).toBeUndefined()
 expect(h.store.wasBound(sessionId)).toBe(false)
})
const turnEnd = (agent: { session: { snapshotEvents(): readonly { type: string; data: unknown }[] } }) => (agent.session.snapshotEvents().filter(e => e.type === 'turn/end').at(-1)?.data as { reason: { kind: string; error?: { message: string } } } | undefined)?.reason
/** Counts `agent.model.select` calls on every managed child and whether each ran inside that child's `agent/created`. */
function watchChildSelect(h: RealHarness) {
 const calls: { childId: string; selection: unknown; inCreated: boolean }[] = []
 const inCreated = new Set<string>()
 h.ctx.on('agent/created', ({ agent, source }) => {
  if (agent.session.header.origin !== 'subagent' || source !== 'startup') return undefined
  inCreated.add(agent.id)
  const original = agent.model.select.bind(agent.model)
  agent.model.select = (selection) => { calls.push({ childId: agent.id, selection: { ...selection }, inCreated: inCreated.has(agent.id) }); original(selection) }
  return undefined
 }, { prepend: true })
 h.ctx.on('agent/created', ({ agent }) => { inCreated.delete(agent.id); return undefined })
 return calls
}
it('spec Scenario "子路由在 step 1 生效且不写默认"', async () => {
 const h = await realHarness()
 const selectCalls = watchChildSelect(h)
 const step1: unknown[] = []
 h.ctx.on('agent/pre-step', async (payload, next) => { const d = await next(); if (payload.agent.session.header.origin === 'subagent' && payload.step === 1) step1.push({ ...payload.modelSelection }); return d })
 let inner: unknown, outer: unknown, requests = 0
 h.ctx.on('agent/request', async (payload, next) => { const config = await next(); if (payload.agent.session.header.origin === 'subagent') inner = JSON.parse(JSON.stringify(config)); return config })
 h.ctx.on('agent/request', async (payload, next) => { const config = await next(); if (payload.agent.session.header.origin === 'subagent') { outer = JSON.parse(JSON.stringify(config)); requests++ } return config }, { prepend: true })
 h.jev.set(json(200, { answers: { capability: { choice: 'bounded' }, depth: { choice: 'baseline' } } }))
 expect((await h.invoke()).isError).not.toBe(true)
 await h.settle()
 const child = h.liveChild()!
 const route = { provider: 'claude', model: 'claude-haiku-5-5', reasoningEffort: 'medium' }
 expect(h.store.get(child.id)).toMatchObject({ status: 'applied', route })
 expect(selectCalls).toEqual([{ childId: child.id, selection: route, inCreated: true }])
 expect(step1).toEqual([route])
 expect(child.session.requestHeader()?.config).toMatchObject(route)
 expect(h.calls.filter(c => c.sessionId === child.id).map(c => ({ provider: c.provider, model: c.model, reasoningEffort: c.reasoningEffort }))).toEqual([route])
 expect(h.defaults).toEqual([]); expect(h.selections).toEqual([])
 expect(requests).toBe(1); expect(outer).toEqual(inner)
 expect(turnEnd(child)).toEqual({ kind: 'completed' })
 expect(h.jev.bodies).toHaveLength(1)
})
it('0.3 uses the official live allowlist, including when the only allowed route is the parent model', async () => {
 const parentRoute = { provider: 'claude', model: 'claude-opus-5-5' }
 const h = await harness(false, false, 'claude', false, {}, undefined, { real: true, allowedModels: [parentRoute] })
 h.parent.session.append('subagent/model-selection-policy', { allowedModels: [parentRoute] })
 h.jev.set(json(200, { answers: { capability: { choice: 'bounded' }, depth: { choice: 'higher' } } }))
 expect((await h.invoke()).isError).not.toBe(true)
 await h.settle()
 const child = h.liveChild()!
 const route = { ...parentRoute, reasoningEffort: 'high' }
 expect(h.calls.filter(c => c.sessionId === child.id)).toEqual([expect.objectContaining(route)])
 expect(h.store.get(child.id)).toMatchObject({ status: 'applied', route })
})
it.each(['missing', 'throws', 'malformed', 'disabled'] as const)('first route falls back and notifies when live permission is %s', async kind => {
 const h = await realHarness()
 const service = h.ctx.subagentModelSelection
 if (kind === 'missing') Object.defineProperty(service, 'allowedRoutes', { value: undefined })
 else vi.spyOn(service, 'allowedRoutes').mockImplementation(() => {
  if (kind === 'throws') throw new Error('settings offline')
  if (kind === 'malformed') return [{ provider: 'claude', model: 'claude-haiku-5-5' }, null] as never
  return undefined
 })
 expect((await h.invoke()).isError).not.toBe(true)
 await h.settle()
 const child = h.liveChild()!
 expect(h.jev.bodies).toHaveLength(1)
 expect(h.calls.filter(c => c.sessionId === child.id)).toEqual([expect.objectContaining({ provider: 'claude', model: 'claude-opus-5-5', reasoningEffort: 'medium' })])
 expect(h.store.get(child.id)).toMatchObject({ status: 'unsupported', reason: 'no-usable-route' })
 expect(h.store.get(child.id)?.route).toBeUndefined()
 expect(await h.callEndpoint('state', { sessionId: h.parent.id })).toMatchObject({ childNotice: { childId: child.id, reason: 'no-usable-route' } })
})
it('spec Scenario "官方参数校验失败的创建不请求 Jev"', async () => {
 const h = await realHarness()
 const created: string[] = []
 h.ctx.on('agent/created', ({ agent }) => { if (agent.session.header.origin === 'subagent') created.push(agent.id); return undefined })
 // The official tool pairs `provider` with `model` and rejects this call before it creates any child.
 const result = await h.invoke({ model: 'claude-haiku-5-5' })
 expect(result.isError).toBe(true)
 expect(created).toEqual([]); expect(h.liveChild()).toBeUndefined()
 expect(h.jev.bodies).toHaveLength(0)
 const dir = join(h.home, 'state/auto-model-routing/policy-v2')
 expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])
})
it('spec Scenario "created 等待 Jev 期间取消创建"', async () => {
 const h = await realHarness()
 const selectCalls = watchChildSelect(h)
 const unhandled: unknown[] = []; const onUnhandled = (reason: unknown) => unhandled.push(reason); process.on('unhandledRejection', onUnhandled)
 try {
  let childId = ''
  h.ctx.on('agent/created', ({ agent }) => { if (agent.session.header.origin === 'subagent') childId = agent.id; return undefined }, { prepend: true }) // outermost: runs before the plugin starts waiting
  let requests = 0
  h.ctx.on('agent/request', async (payload, next) => { if (payload.agent.session.header.origin === 'subagent') requests++; return next() })
  h.jev.set(() => { /* never answer: the judgement stays in flight inside agent/created */ })
  const abort = new AbortController()
  const running = h.invoke({}, abort.signal)
  await expect.poll(() => h.jev.bodies.length).toBe(1)
  expect(childId).not.toBe('')
  expect(h.calls.filter(c => c.sessionId === childId)).toHaveLength(0)
  abort.abort(new Error('cancel creation'))
  await running.catch(() => undefined)
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(selectCalls).toEqual([]); expect(requests).toBe(0)
  expect(h.calls.filter(c => c.sessionId === childId)).toHaveLength(0)
  expect(h.defaults).toEqual([]); expect(h.selections).toEqual([])
  expect(h.ctx.agents.get(SessionId(childId))).toBeUndefined(); expect(h.liveChild()).toBeUndefined()
  // The persistent record survives (as in 0.2.1), degraded to jev-cancelled; the binding marker stays.
  expect(h.store.get(childId)).toMatchObject({ status: 'unsupported', reason: 'jev-cancelled' })
  expect(h.store.wasBound(childId)).toBe(true)
  expect(h.modes.get(h.parent.id)?.mode).toBe('AUTO')
  expect(unhandled).toEqual([])
 } finally { process.off('unhandledRejection', onUnhandled) }
})
/** A managed-looking child interrupted before its first request (no request/header), released so the next delivery cold-resumes it. */
async function interruptedChild(h: RealHarness) {
 const gate = { block: true }
 h.ctx.on('agent/pre-step', async (payload, next) => { const d = await next(); return gate.block && payload.agent.session.header.origin === 'subagent' ? { kind: 'reject' as const } : d }, { prepend: true })
 h.modes.set(h.parent.id, { mode: 'MANUAL' }) // created unmanaged; the record 0.2.1 would have left is written by the caller
 const activation = await h.ctx.subagents.startActivation({
  parent: h.parent, provider: 'spawn', label: 'Interrupted child', prompt: [{ type: 'text', text: 'first task' }],
  signal: new AbortController().signal, delivery: 'caller',
 })
 await h.settle()
 const childId = activation.childId
 expect(h.liveChild()!.session.requestHeader()).toBeUndefined()
 expect(h.liveChild()!.model.current()).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5', reasoningEffort: 'medium' }) // the parent snapshot
 h.modes.set(h.parent.id, { mode: 'AUTO' })
 await activation.dispose()
 expect(h.ctx.agents.get(SessionId(childId))).toBeUndefined()
 const resumeSelects: unknown[] = []
 h.ctx.on('agent/created', ({ agent, source }) => {
  if (source !== 'resume' || agent.id !== childId) return undefined
  const original = agent.model.select.bind(agent.model)
  agent.model.select = (selection) => { resumeSelects.push({ ...selection }); original(selection) }
  return undefined
 }, { prepend: true })
 gate.block = false
 const resume = async () => { await h.ctx.subagents.sendMessage(h.parent, SessionId(childId), [{ type: 'text', text: 'resume the work' }], { signal: new AbortController().signal }); await h.settle() }
 return { childId, resumeSelects, resume }
}
const interruptedRecord = (h: RealHarness, childId: string, extra: Record<string, unknown> = {}) => ({ childId, parentId: h.parent.id, rootId: h.parent.id, path: 'ordinary', family: 'claude', explicit: { provider: 'claude' }, parentSelection: { provider: 'claude', model: 'claude-opus-5-5', reasoningEffort: 'medium' }, status: 'recommended', route: { provider: 'claude', model: 'claude-haiku-5-5', reasoningEffort: 'low' }, ...extra })
it('spec Scenario "从 0.2.1 中断状态恢复的子会话补写 route"', async () => {
 const h = await realHarness()
 const { childId, resumeSelects, resume } = await interruptedChild(h)
 const route = { provider: 'claude', model: 'claude-haiku-5-5', reasoningEffort: 'low' }
 h.store.create(interruptedRecord(h, childId) as never)
 const judged = h.jev.bodies.length
 await resume()
 const child = h.liveChild()!
 expect(child.id).toBe(childId)
 expect(resumeSelects).toEqual([route])
 expect(child.session.requestHeader()?.config).toMatchObject(route)
 expect(h.calls.filter(c => c.sessionId === childId).map(c => ({ provider: c.provider, model: c.model, reasoningEffort: c.reasoningEffort }))).toEqual([route])
 expect(h.jev.bodies).toHaveLength(judged); expect(h.defaults).toEqual([]); expect(h.selections).toEqual([])
 expect(h.store.get(childId)).toMatchObject({ status: 'applied', route })
})
it.each(['missing', 'corrupt', 'parent', 'failed'] as const)('resume keeps failing closed on the real chain without writing a route (%s)', async kind => {
 const h = await realHarness()
 const { childId, resumeSelects, resume } = await interruptedChild(h)
 const file = childFile(h.home, childId)
 mkdirSync(join(h.home, 'state/auto-model-routing/policy-v2'), { recursive: true })
 writeFileSync(`${file}.bound`, childId)
 if (kind === 'corrupt') writeFileSync(file, 'BROKEN')
 if (kind === 'parent') writeFileSync(file, JSON.stringify(interruptedRecord(h, childId, { parentId: 'foreign-parent' })))
 if (kind === 'failed') writeFileSync(file, JSON.stringify(interruptedRecord(h, childId, { status: 'failed' })))
 const judged = h.jev.bodies.length
 await resume()
 expect(resumeSelects).toEqual([])
 expect(h.calls.filter(c => c.sessionId === childId)).toHaveLength(0)
 expect(h.jev.bodies).toHaveLength(judged)
 const end = turnEnd(h.liveChild()!)
 expect(end?.kind).toBe('error')
 expect(end?.error?.message).toContain({ missing: '决策记录缺失', corrupt: '子任务决策无法恢复', parent: '决策身份不匹配', failed: '实际应用失败' }[kind])
})
it.each(['allowed', 'denied', 'open fails', 'read fails'] as const)('cold grandchild checks its cold direct parent snapshot (%s)', async scenario => {
 const h = await realHarness()
 const signal = new AbortController().signal
 const start = (parent: H['parent']) => h.ctx.subagents.startActivation({
  parent, provider: 'spawn', label: 'Fixture child', prompt: [{ type: 'text', text: 'first task' }], signal, delivery: 'caller',
 })
 const parent = await start(h.parent)
 const directParent = h.ctx.agents.get(parent.childId)!
 await directParent.whenIdle()
 directParent.session.append('subagent/model-selection-policy', {
  allowedModels: [{ provider: 'claude', model: scenario === 'denied' ? 'claude-opus-5-5' : 'claude-haiku-5-5' }],
 })
 const activation = await start(directParent)
 await h.ctx.agents.get(activation.childId)!.whenIdle()
 await activation.dispose()
 await parent.dispose()
 expect(h.ctx.agents.get(parent.childId)).toBeUndefined()
 const record = interruptedRecord(h, activation.childId, { parentId: parent.childId })
 h.store.create(record as never)
 const file = childFile(h.home, activation.childId)
 const bytes = readFileSync(file)
 const marker = readFileSync(`${file}.bound`)
 const adapterCalls = h.calls.length
 // Let the runtime resolve ancestry before injecting a failure into AUTO's request-time check.
 let childRequest = false
 h.ctx.on('agent/request', async ({ agent }, next) => {
  if (agent.id !== activation.childId) return next()
  childRequest = true
  try { return await next() } finally { childRequest = false }
 }, { prepend: true })
 const realOpen = h.ctx.sessionData.open.bind(h.ctx.sessionData)
 const readEvents = vi.fn().mockRejectedValue(new Error('cannot read direct parent events'))
 const open = vi.spyOn(h.ctx.sessionData, 'open').mockImplementation(async (id, options) => {
  const parentRead = childRequest && id === parent.childId && options.mode === 'read'
  if (parentRead && scenario === 'open fails') throw new Error('cannot open direct parent')
  const source = await realOpen(id, options)
  if (parentRead && scenario === 'read fails') source.readEvents = readEvents
  return source
 })
 try {
  await h.ctx.subagents.sendMessage(h.parent, activation.childId, [{ type: 'text', text: 'resume the grandchild' }], { signal })
  const child = h.ctx.agents.get(activation.childId)!
  await child.whenIdle()
  expect(h.ctx.agents.get(parent.childId)).toBeUndefined()
  expect(open).toHaveBeenCalledWith(parent.childId, expect.objectContaining({ mode: 'read' }))
  if (scenario === 'read fails') expect(readEvents).toHaveBeenCalledOnce()
  if (scenario === 'allowed') {
   expect(turnEnd(child)).toEqual({ kind: 'completed' })
   expect(h.calls.slice(adapterCalls)).toEqual([expect.objectContaining(record.route)])
   expect(h.store.get(child.id)?.status).toBe('applied')
  } else {
   expect(turnEnd(child)).toMatchObject({ kind: 'error', error: { message: expect.stringContaining('允许列表') } })
   expect(h.calls).toHaveLength(adapterCalls)
   expect(readFileSync(file)).toEqual(bytes)
   expect(readFileSync(`${file}.bound`)).toEqual(marker)
  }
  expect(h.jev.bodies).toHaveLength(0)
 } finally { open.mockRestore() }
})
it.each([
 ['cap lowered', (h: RealHarness) => h.configure({ effortCap: 'medium' })],
 ['catalog unavailable', (h: RealHarness) => { h.ctx.llm.listModels = async () => { throw new Error('offline') } }],
 ['route revoked', (h: RealHarness) => vi.spyOn(h.ctx.subagentModelSelection, 'allowedRoutes').mockReturnValue([{ provider: 'claude', model: 'claude-opus-5-5' }])],
 ['allowlist unavailable', (h: RealHarness) => vi.spyOn(h.ctx.subagentModelSelection, 'allowedRoutes').mockImplementation(() => { throw new Error('settings offline') })],
] as const)('spec Scenario "同一步重试前门禁失效" (%s)', async (name, revoke) => {
 let revoked = false, failedOnce = false
 const h = await realHarness(request => {
  // The first child attempt fails with a retryable provider error; the retry must then be refused by the live gate.
  if (request.sessionId === 'parent' || failedOnce) return undefined
  failedOnce = true
  return (async function* () { yield { type: 'finish', reason: { kind: 'error', failure: { message: 'temporary', code: 'TEMP' } } } as never })()
 })
 let recordBeforeRetry = ''
 const agentRequests: string[] = []
 h.ctx.on('agent/request', async (payload, next) => { if (payload.agent.session.header.origin === 'subagent') agentRequests.push(`${payload.turn}:${payload.step}`); return next() })
 h.ctx.on('agent/request-error', async (payload, next) => {
  await next()
  if (payload.agent.session.header.origin !== 'subagent') return { kind: 'fail' as const } as never
  if (!revoked) {
   recordBeforeRetry = readFileSync(childFile(h.home, payload.agent.id), 'utf8')
   revoked = true
   revoke(h)
  }
  return { kind: 'retry' as const } as never
 })
 h.jev.set(json(200, { answers: { capability: { choice: 'bounded' }, depth: { choice: 'higher' } } }))
 expect((await h.invoke()).isError).not.toBe(true)
 await h.settle()
 const child = h.liveChild()!
 const record = h.store.get(child.id)!
 expect(record.route).toMatchObject({ provider: 'claude', model: 'claude-haiku-5-5', reasoningEffort: 'high' })
 // Attempt 1 passed verification and reached the adapter; the retry's `agent/request` was dispatched (same step) and refused it.
 expect(agentRequests).toEqual(['1:1', '1:1'])
 expect(h.calls.filter(c => c.sessionId === child.id)).toHaveLength(1)
 const end = turnEnd(child)
 expect(end?.kind, name).toBe('error')
 expect(end?.error?.message ?? '').toMatch(/effort|catalog|目录|允许|offline|unavailable|不可用|cap/i)
 // Route, record and the child's selection are untouched.
 expect(readFileSync(childFile(h.home, child.id), 'utf8')).toBe(recordBeforeRetry)
 expect(child.model.current()).toMatchObject(record.route!)
})
