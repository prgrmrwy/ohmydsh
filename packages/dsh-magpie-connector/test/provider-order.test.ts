import { afterEach, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mountRealHost, until } from './support/host.js'
import { createGateway, json } from './support/gateway.js'
import { LINE_ID, lineCredentials } from './support/line.js'
import { orderByCatalog } from '../src/host/catalog.js'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose() })
const route = (key: string) => `dsh-magpie-connector-${key}`
const knownOwners = (home: string) => (JSON.parse(readFileSync(join(home, 'plugins/dsh-magpie-connector/settings.json'), 'utf8')) as { knownOwners?: string[] }).knownOwners
const view = async (host: { call: (r: 'settings') => Promise<Response> }) => await (await host.call('settings')).json() as Record<string, any>

async function mount(data: unknown[], extra: Record<string, unknown> = {}) {
  const gateway = await createGateway()
  gateway.handlers.set('GET /v1/models', json({ data }))
  const host = await mountRealHost({ credentials: lineCredentials('mk-order'), settings: { lines: [{ id: LINE_ID, baseUrl: gateway.baseUrl, accessMode: 'direct' }], ...extra } })
  cleanup.push(gateway.close, () => host.dispose())
  return { host, gateway }
}
const magpieProviders = (host: { llm: { listProviders(): { id: string }[] } }) => host.llm.listProviders().filter(p => p.id.startsWith('dsh-magpie-connector')).map(p => p.id)
const groupKeys = async (host: { call: (r: 'settings') => Promise<Response> }) => ((await view(host)).groups as { provider: string }[]).map(g => g.provider)
const resync = (host: { call: (r: 'settings', body?: unknown) => Promise<Response> }) => host.call('settings', { resync: true })

test('test_provider_order_01 spec Scenario "分组顺序跟随网关目录，选择器与设置页同序"', async () => {
  // Recalled owners are in an older order; this catalog lists routing first, then claude, then opencode-go.
  const { host } = await mount([
    { id: 'group/ds', owned_by: 'opencode-go' },
    { id: 'claude/claude-fable-5-2', owned_by: 'claude' },
    { id: 'opencode-go/kimi-k3', owned_by: 'opencode-go' },
  ], { knownOwners: ['opencode-go', 'claude'] })
  await until(() => host.ownRoutes().includes(route('routing')), 'routing route')
  await until(() => knownOwners(host.home)?.[0] === 'routing', 'reordered')
  expect(knownOwners(host.home)).toEqual(['routing', 'claude', 'opencode-go'])
  expect(magpieProviders(host)).toEqual([route('routing'), route('claude'), route('opencode-go')])
  expect(await groupKeys(host)).toEqual(['routing', 'claude', 'opencode-go'])
})

test('test_provider_order_02 spec Scenario "没有 routing 时厂商顺序保持不变"', async () => {
  const { host } = await mount([
    { id: 'claude/a', owned_by: 'claude' },
    { id: 'codex/b', owned_by: 'codex' },
    { id: 'opencode-go/c', owned_by: 'opencode-go' },
  ])
  await until(() => host.ownRoutes().length >= 3, 'routes')
  expect(magpieProviders(host)).toEqual([route('claude'), route('codex'), route('opencode-go')])
  expect(await groupKeys(host)).toEqual(['claude', 'codex', 'opencode-go'])
})

test('test_provider_order_03 spec Scenario "网关调整顺序后刷新模型列表即重排，无需重启"', async () => {
  const { host, gateway } = await mount([
    { id: 'group/ds', owned_by: 'opencode-go' },
    { id: 'claude/a', owned_by: 'claude' },
    { id: 'codex/b', owned_by: 'codex' },
  ])
  await until(() => host.ownRoutes().length >= 3, 'routes')
  expect(magpieProviders(host)).toEqual([route('routing'), route('claude'), route('codex')])
  // The user drags codex first and the routing groups last in Magpie, then clicks 刷新模型列表.
  gateway.handlers.set('GET /v1/models', json({ data: [
    { id: 'codex/b', owned_by: 'codex' },
    { id: 'claude/a', owned_by: 'claude' },
    { id: 'group/ds', owned_by: 'opencode-go' },
  ] }))
  expect((await resync(host)).status).toBe(200)
  expect(magpieProviders(host)).toEqual([route('codex'), route('claude'), route('routing')])
  expect(await groupKeys(host)).toEqual(['codex', 'claude', 'routing'])
  expect(knownOwners(host.home)).toEqual(['codex', 'claude', 'routing'])
})

test('test_provider_order_04 spec Scenario "厂商键大小写不同仍按归属顺序排列"', async () => {
  const { host } = await mount([
    { id: 'group/ds', owned_by: 'opencode-go' },
    { id: 'm/a', owned_by: 'Claude' },
  ])
  await until(() => host.ownRoutes().includes(route('routing')), 'routing route')
  await until(async () => (await groupKeys(host)).length >= 2, 'groups')
  // `provider` keeps the gateway's raw case; ordering compares the normalized owner ('claude').
  expect(await groupKeys(host)).toEqual(['routing', 'Claude'])
})

test('test_provider_order_05 spec Scenario "目录中暂缺的已知归属保留在后，routing 未准入时按回退归属计"', () => {
  const catalog = [
    { owner: 'routing', fallbackOwner: 'opencode-go' },
    { owner: 'claude' },
    { owner: 'zz' },
  ]
  // routing not known: its entry counts under opencode-go; zz is not admitted, so it is never placed.
  expect(orderByCatalog(catalog, ['claude', 'deepseek', 'opencode-go'])).toEqual(['opencode-go', 'claude', 'deepseek'])
  // routing known: it takes its own place; absent owners keep their relative order at the end.
  expect(orderByCatalog(catalog, ['deepseek', 'claude', 'routing', 'opencode-go'])).toEqual(['routing', 'claude', 'deepseek', 'opencode-go'])
})
