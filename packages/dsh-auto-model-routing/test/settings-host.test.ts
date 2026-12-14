import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { settingsHost } from '../src/settings-host.js'
import { SettingsStore } from '../src/settings.js'

function fixture(credentials?: unknown) {
 const ctx = new Context()
 ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([{ source:'process', values:{ OPENROUTER_API_KEY:'test-secret' } }]) as never)
 if (credentials) ctx.provide('credentials', credentials as never)
 ctx.provide('llm', {
  listProviders: () => [{ id:'codex' }],
  listModels: async () => [{ id:'good', name:'Good' },{ id:'broken', name:'Broken' }],
  resolveModelInfo: async (_provider:string,model:string) => { if(model==='broken') throw new Error('catalog failure'); return { reasoning:{efforts:[{id:'medium'}]} } },
 } as never)
 return settingsHost(ctx,new SettingsStore(join(mkdtempSync(join(tmpdir(),'amr-settings-host-')),'config.json')))
}
it.each(['dsh-magpie-connect','dsh-magpie-connector','traex'])('%s catalog is read per provider without a provider registry',async(provider)=>{
 const ctx=new Context()
 ctx.provide('launchEnvironment',createLaunchEnvironmentSnapshot([{source:'process',values:{}}]) as never)
 const listed:string[]=[]
 ctx.provide('llm',{listProviders:()=>[{id:provider},{id:'opencode-go'},{id:'unlisted'}],listModels:async(id:string)=>{listed.push(id);return [{id:'opencode-go/kimi-k3',name:'Kimi'}]},resolveModelInfo:async()=>({reasoning:{efforts:[{id:'high'}],defaultEffort:'high'}})} as never)
 ctx.provide('subagentModelSelection' as never,{allowedRoutes:()=>[{provider,model:'opencode-go/kimi-k3'},{provider:'opencode-go',model:'opencode-go/kimi-k3'}]} as never)
 const store=new SettingsStore(join(mkdtempSync(join(tmpdir(),'magpie-catalog-')),'config.json'))
 const host=settingsHost(ctx,store)
 const one=await host.catalog(provider)
 expect(one.models).toEqual([expect.objectContaining({provider,model:'opencode-go/kimi-k3',defaultEffort:'high'})])
 expect(one.childAllowlist.allowedModels).toEqual([{provider,model:'opencode-go/kimi-k3'},{provider:'opencode-go',model:'opencode-go/kimi-k3'}])
 listed.length=0
 const view=await host.catalog()
 // The settings view only reads providers the allowlist names, never every host provider.
 expect(new Set(listed)).toEqual(new Set([provider,'opencode-go']))
 expect(view.models.map(m=>m.provider).sort()).toEqual([provider,'opencode-go'].sort())
})
it('provider catalog samples permissions after asynchronous model metadata loads', async () => {
 const ctx = new Context()
 ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([{ source: 'process', values: {} }]) as never)
 const target = { provider: 'codex', model: 'gpt-6-luna' }
 const remaining = { provider: 'codex', model: 'gpt-6.1-sol' }
 let allowed = [target, remaining]
 ctx.provide('subagentModelSelection', { allowedRoutes: () => allowed } as never)
 ctx.provide('llm', {
  listProviders: () => [{ id: target.provider }],
  listModels: async () => [{ id: target.model, name: target.model }],
  resolveModelInfo: async () => { allowed = [remaining]; return {} },
 } as never)
 const host = settingsHost(ctx, new SettingsStore(join(mkdtempSync(join(tmpdir(), 'amr-catalog-')), 'config.json')))
 expect((await host.catalog(target.provider)).childAllowlist).toEqual({ status: 'enabled', allowedModels: [remaining] })
})
it('provider keys are explicit and cannot mutate another service credential',async()=>{
 const writes:unknown[]=[];const refs:unknown[]=[]
 const host=fixture({describe:async(ref:unknown)=>{refs.push(ref);return {configured:false,writable:true}},set:async(ref:unknown,value:string)=>{writes.push([ref,value])},resolve:async(ref:unknown)=>{refs.push(ref);return undefined}})
 expect((await host.endpoint('setKey',{provider:'typesafe',value:'synthetic-key'})).status).toBe(200)
 expect(JSON.stringify(writes)).toContain('TYPESAFE_API_KEY');expect(JSON.stringify(writes)).not.toContain('OPENROUTER_API_KEY')
 expect((await host.endpoint('setKey',{provider:'invalid',value:'synthetic-key'})).status).toBe(400)
 expect(writes).toHaveLength(1)
})
it('spec Scenario "key 的只读来源与迁移"',async()=>{
 let writes=0
 const host=fixture({describe:async()=>({configured:true,source:'env',writable:false}),set:async()=>{writes++},unset:async()=>{writes++}})
 for(const value of ['new-secret',null]){
  const response=await host.endpoint('setKey',{value})
  expect(response.status).toBe(409)
  expect(await response.text()).not.toContain('new-secret')
 }
 expect(writes).toBe(0)
})
it('credential_service_failure_never_echoes_error_or_uses_environment_fallback',async()=>{
 const host=fixture({describe:async()=>({configured:true,writable:true}),set:async()=>{throw new Error('test-secret')},resolve:async()=>{throw new Error('secret-resolve')}})
 const response=await host.endpoint('setKey',{value:'new-secret'})
 expect(response.status).toBe(500)
 expect(await response.text()).not.toContain('test-secret')
 await expect(host.credential('OPENROUTER_API_KEY')).rejects.toThrow('secret-resolve')
})
it('absent_credentials_read_launch_environment_and_failed_models_do_not_hide_healthy_catalog',async()=>{
 const host=fixture()
 expect((await host.credential('OPENROUTER_API_KEY'))?.value).toBe('test-secret')
 const view=await host.read()
 expect(view.childAllowlist.status).toBe('unavailable')
 expect(view.models).toEqual([])
 expect((await host.catalog('codex')).models).toEqual([{provider:'codex',model:'good',name:'Good',reasoningEfforts:['medium']}])
 expect(view.key).toMatchObject({configured:true,writable:false,available:false})
 expect(JSON.stringify(view)).not.toContain('test-secret')
})

it('spec Scenario "测试连接使用所选预设"', async () => {
  const { harness: mainHarness, closeHarness } = await import('./host-harness.js')
  const { json } = await import('./fake-jev.js')
  const { resolvePreset } = await import('../src/presets/index.js')
  const h = await mainHarness(json(200, { answers: { capability: { choice: 'bounded' }, depth: { choice: 'baseline' } } }), { storedKey: 'k-test' })
  try {
    const service = { provider: 'custom', endpoint: `${h.jev.base}/decide` }
    h.configure({ preset: 'effort-as-verification', decisionService: service })
    const release = h.holdCredentials()
    const first = h.invoke('testDecision', {})
    await release.reached
    h.configure({ preset: 'reasoning-depth', decisionService: service })
    release()
    await first
    expect(h.jev.bodies).toHaveLength(1)
    const sent = h.jev.bodies[0] as { state: string; questions: unknown }
    expect(sent.questions).toEqual(resolvePreset('effort-as-verification').rubric)
    expect(sent.state).toBe('Public connection test: sort the numbers [3,1,2] in ascending order.')
    await h.invoke('testDecision', {})
    expect((h.jev.bodies[1] as { questions: unknown }).questions).toEqual(resolvePreset('reasoning-depth').rubric)
  } finally { await closeHarness() }
})
