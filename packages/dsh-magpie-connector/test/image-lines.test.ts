import { afterEach, expect, test, vi } from 'vitest'
import { registerRoutes, type FetchRegistration } from '../src/host/routes.js'
import { MagpieRuntime } from '../src/host/runtime.js'
import { parseImageModels } from '../src/host/image-lines.js'
import { createGateway, json } from './support/gateway.js'
import { LINE_ID, LINE_ID_2, line, lineCredentials, memoryStore, seedAccess, seedKey } from './support/line.js'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const entry of cleanup.splice(0).reverse()) await entry() })

const IMAGE_LIST = { data: [{ id: 'codex/gpt-image-2', kind: 'image', modalities: { input: ['text'], output: ['image'] }, supported_endpoint_types: ['image-generation'] }] }
const LINE_ID_3 = '0badf00d'

function register(runtime: MagpieRuntime) {
  const routes: FetchRegistration[] = []
  const registered = registerRoutes({ register: route => { routes.push(route); return () => {} } }, runtime)
  cleanup.push(async () => registered.dispose())
  const call = (path: string, method: string, body?: unknown) =>
    routes.find(route => route.path === `/api/dsh-magpie-connector/${path}` && route.methods.includes(method as 'GET'))?.fetch(new Request(`http://dsh/api/dsh-magpie-connector/${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
  return { routes, call }
}

test('spec Scenario "能生图的直连线路"', async () => {
  const g = await createGateway(); cleanup.push(g.close)
  g.handlers.set('GET /v1/models', json(IMAGE_LIST))
  const runtime = new MagpieRuntime(lineCredentials('K1').service, memoryStore([line(g.baseUrl)])); cleanup.push(() => runtime.dispose())
  const { call } = register(runtime)
  const body = await (await call('image-lines', 'GET'))!.json()
  expect(body).toEqual({ lines: [{ lineId: LINE_ID, status: 'available', models: [{ id: 'codex/gpt-image-2', edit: false }] }] })
  expect(g.requests).toHaveLength(1)
  expect(g.requests[0]).toMatchObject({ method: 'GET', path: '/v1/models', query: '?kind=image' })
  expect(g.requests[0]!.headers.authorization).toBe('Bearer K1')
})

test('spec Scenario "Access 与不完整线路不发请求"', async () => {
  const a = await createGateway(), b = await createGateway(); cleanup.push(a.close, b.close)
  const credentials = lineCredentials('K1')
  seedAccess(credentials, LINE_ID)
  const store = memoryStore([line(a.baseUrl.replace('http:', 'https:'), LINE_ID, 'cloudflare'), line(b.baseUrl, LINE_ID_2)])
  const runtime = new MagpieRuntime(credentials.service, store); cleanup.push(() => runtime.dispose())
  expect(await runtime.imageLines()).toEqual([{ lineId: LINE_ID, status: 'access' }, { lineId: LINE_ID_2, status: 'incomplete' }])
  expect(a.requests).toHaveLength(0)
  expect(b.requests).toHaveLength(0)
})

test('spec Scenario "检测不触发其它副作用"', async () => {
  const a = await createGateway(), b = await createGateway(); cleanup.push(a.close, b.close)
  for (const g of [a, b]) g.handlers.set('GET /v1/models', json(IMAGE_LIST))
  const credentials = lineCredentials('K1'); seedKey(credentials, 'K2', LINE_ID_2)
  const published: unknown[] = []
  const runtime = new MagpieRuntime(credentials.service, memoryStore([line(a.baseUrl), line(b.baseUrl, LINE_ID_2)]), routes => { published.push(routes) }); cleanup.push(() => runtime.dispose())
  await runtime.settings()
  expect(runtime.selectedLineId).toBe(LINE_ID)
  await runtime.imageLines()
  for (const [g, key] of [[a, 'Bearer K1'], [b, 'Bearer K2']] as const) {
    expect(g.requests.map(r => `${r.method} ${r.path}${r.query}`)).toEqual(['GET /v1/models?kind=image'])
    expect(g.requests[0]!.headers.authorization).toBe(key)
  }
  expect(runtime.selectedLineId).toBe(LINE_ID)
  expect(published).toHaveLength(0)
})

test('spec Scenario "无生图模型与失败"', async () => {
  const a = await createGateway(), b = await createGateway(); cleanup.push(a.close, b.close)
  a.handlers.set('GET /v1/models', json({ data: [{ id: 'chat-1', modalities: { input: ['text'], output: ['text'] } }] }))
  b.handlers.set('GET /v1/models', res => { res.writeHead(500); res.end('bad key mk-secret-B') })
  const credentials = lineCredentials('K1'); seedKey(credentials, 'mk-secret-B', LINE_ID_2)
  const runtime = new MagpieRuntime(credentials.service, memoryStore([line(a.baseUrl), line(b.baseUrl, LINE_ID_2)])); cleanup.push(() => runtime.dispose())
  const [first, second] = await runtime.imageLines()
  expect(first).toEqual({ lineId: LINE_ID, status: 'none' })
  expect(second!.status).toBe('error')
  expect(second!.reason).toContain('[redacted]')
  expect(JSON.stringify(second)).not.toContain('mk-secret-B')
})

test('spec Scenario "按声明字段判定"', () => {
  expect(parseImageModels({ data: [
    { id: 'a', kind: 'image', supported_endpoint_types: ['image-generation', 'image-edit'] },
    { id: 'b', modalities: { input: ['text', 'image'], output: ['image'] } },
    { id: 'c', modalities: { output: ['text'] } },
    { id: '', kind: 'image' },
  ] })).toEqual([{ id: 'a', edit: true }, { id: 'b', edit: true }])
  expect(() => parseImageModels({ models: [] })).toThrow()
})

test('spec Scenario "key 变化后重新检测" and explicit refresh', async () => {
  const g = await createGateway(); cleanup.push(g.close)
  g.handlers.set('GET /v1/models', json(IMAGE_LIST))
  const credentials = lineCredentials('K1')
  const runtime = new MagpieRuntime(credentials.service, memoryStore([line(g.baseUrl)])); cleanup.push(() => runtime.dispose())
  await runtime.imageLines(); await runtime.imageLines()
  expect(g.requests).toHaveLength(1)
  seedKey(credentials, 'K-new')
  await runtime.imageLines()
  expect(g.requests).toHaveLength(2)
  expect(g.requests[1]!.headers.authorization).toBe('Bearer K-new')
  await runtime.imageLines(true)
  expect(g.requests).toHaveLength(3)
})

test('spec Scenario "并发读取只检测一次"', async () => {
  const g = await createGateway(); cleanup.push(g.close)
  g.handlers.set('GET /v1/models', json(IMAGE_LIST))
  const runtime = new MagpieRuntime(lineCredentials('K1').service, memoryStore([line(g.baseUrl)])); cleanup.push(() => runtime.dispose())
  const [x, y] = await Promise.all([runtime.imageLines(), runtime.imageLines(true)])
  expect(x).toEqual(y)
  expect(g.requests).toHaveLength(1)
})

test('catalog sync still sends GET /models without a query', async () => {
  const g = await createGateway(); cleanup.push(g.close)
  g.handlers.set('GET /v1/models', json({ data: [{ id: 'm1' }] }))
  const runtime = new MagpieRuntime(lineCredentials('K1').service, memoryStore([line(g.baseUrl)])); cleanup.push(() => runtime.dispose())
  await runtime.start()
  expect(g.requests.filter(r => r.path === '/v1/models').map(r => r.query)).toEqual([''])
})

test('spec Scenario "复制直连线路的 key"', async () => {
  const g = await createGateway(); cleanup.push(g.close)
  const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'info'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')]
  const store = memoryStore([line(g.baseUrl)])
  const runtime = new MagpieRuntime(lineCredentials('mk-test-123').service, store); cleanup.push(() => runtime.dispose())
  const response = (await register(runtime).call('line-key', 'POST', { lineId: LINE_ID }))!
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.json()).toEqual({ key: 'mk-test-123' })
  expect(g.requests).toHaveLength(0)
  expect(JSON.stringify(store.value)).not.toContain('mk-test-123')
  for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain('mk-test-123')
})

test('spec Scenario "Access 与非法请求被拒绝"', async () => {
  const credentials = lineCredentials('mk-test-123'); seedKey(credentials, 'K-access', LINE_ID_2); seedAccess(credentials, LINE_ID_2, 'cf-id-1', 'cf-secret-1')
  const runtime = new MagpieRuntime(credentials.service, memoryStore([line('http://127.0.0.1:9/v1'), line('https://magpie.example/v1', LINE_ID_2, 'cloudflare')])); cleanup.push(() => runtime.dispose())
  const { routes, call } = register(runtime)
  const responses = [
    await call('line-key', 'POST', { lineId: LINE_ID_2 }),
    await call('line-key', 'POST', { lineId: LINE_ID_3 }),
    await call('line-key', 'POST', { lineId: LINE_ID, field: 'accessClientSecret' }),
  ]
  expect(routes.find(r => r.path === '/api/dsh-magpie-connector/line-key')!.methods).toEqual(['POST'])
  for (const response of responses) {
    expect(response!.status).toBe(400)
    const text = await response!.text()
    for (const secret of ['mk-test-123', 'K-access', 'cf-id-1', 'cf-secret-1']) expect(text).not.toContain(secret)
  }
})

test('spec Scenario "设置读取仍不回显"', async () => {
  const g = await createGateway(); cleanup.push(g.close)
  g.handlers.set('GET /v1/models', json(IMAGE_LIST))
  const runtime = new MagpieRuntime(lineCredentials('mk-test-123').service, memoryStore([line(g.baseUrl)])); cleanup.push(() => runtime.dispose())
  const { call } = register(runtime)
  await call('line-key', 'POST', { lineId: LINE_ID })
  expect(await (await call('settings', 'GET'))!.text()).not.toContain('mk-test-123')
  expect(await (await call('image-lines', 'GET'))!.text()).not.toContain('mk-test-123')
  expect((await call('image-lines', 'POST', { refresh: 'yes' }))!.status).toBe(400)
})
