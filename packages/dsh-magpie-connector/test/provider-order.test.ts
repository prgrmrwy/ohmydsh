import { afterEach, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mountRealHost, until } from './support/host.js'
import { createGateway, json } from './support/gateway.js'
import { LINE_ID, lineCredentials } from './support/line.js'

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
  return host
}
const magpieProviders = (host: { llm: { listProviders(): { id: string }[] } }) => host.llm.listProviders().filter(p => p.id.startsWith('dsh-magpie-connector')).map(p => p.id)
const groupKeys = async (host: { call: (r: 'settings') => Promise<Response> }) => ((await view(host)).groups as { provider: string }[]).map(g => g.provider)

test('test_provider_order_01 spec Scenario "routing 后准入时选择器仍排最前，设置页同序"', async () => {
  // routing is not in the recalled owners yet: this sync discovers it and appends it to knownOwners.
  const host = await mount([
    { id: 'opencode-go/kimi-k3', owned_by: 'opencode-go' },
    { id: 'claude/claude-fable-5-2', owned_by: 'claude' },
    { id: 'group/ds', owned_by: 'opencode-go' },
  ], { knownOwners: ['opencode-go', 'claude'] })
  await until(() => host.ownRoutes().includes(route('routing')), 'routing route')
  // Persistence keeps first-seen order (routing is appended last)...
  expect(knownOwners(host.home)).toEqual(['opencode-go', 'claude', 'routing'])
  // ...but the registration order the model picker renders puts routing first.
  expect(magpieProviders(host)).toEqual([route('routing'), route('opencode-go'), route('claude')])
  // The settings page lists the same groups in the same order.
  expect(await groupKeys(host)).toEqual(['routing', 'opencode-go', 'claude'])
})

test('test_provider_order_02 spec Scenario "没有 routing 时厂商顺序保持不变"', async () => {
  const host = await mount([
    { id: 'claude/a', owned_by: 'claude' },
    { id: 'codex/b', owned_by: 'codex' },
    { id: 'opencode-go/c', owned_by: 'opencode-go' },
  ])
  await until(() => host.ownRoutes().length >= 3, 'routes')
  expect(magpieProviders(host)).toEqual([route('claude'), route('codex'), route('opencode-go')])
  expect(await groupKeys(host)).toEqual(['claude', 'codex', 'opencode-go'])
})

test('test_provider_order_03 spec Scenario "routing 已持久化在末尾时也排最前"', async () => {
  const host = await mount([
    { id: 'opencode-go/kimi-k3', owned_by: 'opencode-go' },
    { id: 'group/ds', owned_by: 'opencode-go' },
  ], { knownOwners: ['opencode-go', 'routing'] })
  await until(() => host.ownRoutes().includes(route('routing')), 'routing route')
  // routing was recalled from settings, so its route exists before the first catalog sync: wait for groups.
  await until(async () => (await groupKeys(host)).length >= 2, 'groups')
  expect(knownOwners(host.home)).toEqual(['opencode-go', 'routing'])
  expect(magpieProviders(host)).toEqual([route('routing'), route('opencode-go')])
  expect(await groupKeys(host)).toEqual(['routing', 'opencode-go'])
})

test('test_provider_order_04 spec Scenario "厂商键大小写不同仍按归属顺序排列"', async () => {
  const host = await mount([
    { id: 'm/a', owned_by: 'Claude' },
    { id: 'group/ds', owned_by: 'opencode-go' },
  ])
  await until(() => host.ownRoutes().includes(route('routing')), 'routing route')
  // `provider` keeps the gateway's raw case; ordering compares the normalized owner ('claude').
  expect(await groupKeys(host)).toEqual(['routing', 'Claude'])
})
