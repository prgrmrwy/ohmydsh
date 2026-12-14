import { afterEach, describe, expect, it } from 'vitest'
import { SERVICES_ROUTE, SW_SCRIPT, WS_ROUTE } from '../src/contract.js'
import { positiveControl } from './support/host-harness.js'
import { startProxyFixture } from './support/proxy-fixture.js'
import type { ProxyFixture } from './support/proxy-fixture.js'

describe('代理请求的认证与来源限制', () => {
  let f: ProxyFixture | undefined
  afterEach(async () => {
    await f?.dispose()
    f = undefined
  })

  it('spec Scenario "已认证的同源请求被转发"', async () => {
    f = await startProxyFixture((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('hello')
    })
    const res = await f.get('/', { headers: { 'sec-fetch-site': 'same-origin' } })
    expect(res.status).toBe(200)
    expect(res.text().endsWith('hello')).toBe(true)
    expect(f.upstream.requests).toHaveLength(1)
    expect(f.upstream.requests[0]!.url).toBe('/')
    expect(f.upstream.requests[0]!.headers.host).toBe(`127.0.0.1:${String(f.upstream.port)}`)
  })

  it('spec Scenario "未认证请求不触达上游"', async () => {
    f = await startProxyFixture()
    const res = await f.get('/', { headers: { cookie: undefined, 'sec-fetch-site': undefined } })
    expect(res.status).toBe(401)
    expect(f.upstream.connections).toBe(0)
    // Positive control: the same request WITH the minted cookie does reach the upstream.
    expect((await f.get('/')).status).toBe(200)
    expect(f.upstream.connections).toBe(1)
  })

  it('spec Scenario "其它本机网页借用会话被拒绝"', async () => {
    f = await startProxyFixture()
    // Another loopback page's <img>: valid cookie, same-site, and no Origin header at all.
    const res = await f.get('/delete', { headers: { 'sec-fetch-site': 'same-site', origin: undefined } })
    expect(res.status).toBe(403)
    expect(f.upstream.connections).toBe(0)
    // Positive control: only the Sec-Fetch-Site value differs, and that request is forwarded.
    expect((await f.get('/delete', { headers: { 'sec-fetch-site': 'same-origin', origin: undefined } })).status).toBe(200)
    expect(f.upstream.connections).toBe(1)
    // `none` (user-initiated, e.g. address bar) is the other admitted value.
    expect((await f.get('/delete', { headers: { 'sec-fetch-site': 'none' } })).status).toBe(200)
  })

  it('spec Scenario "sw.js 适用同一来源检查"', async () => {
    f = await startProxyFixture()
    const sameOrigin = await f.raw({ path: SW_SCRIPT, headers: { 'sec-fetch-site': 'same-origin' } })
    const sameSite = await f.raw({ path: SW_SCRIPT, headers: { 'sec-fetch-site': 'same-site' } })
    const missing = await f.raw({ path: SW_SCRIPT, headers: { 'sec-fetch-site': undefined } })
    expect([sameOrigin.status, sameSite.status, missing.status]).toEqual([200, 403, 403])
    expect(sameOrigin.headers['content-type']).toMatch(/^text\/javascript/)
    // The plugin's SW must not get a wider scope than its directory.
    expect(sameOrigin.headers['service-worker-allowed']).toBeUndefined()
    expect(sameOrigin.headers['cache-control']).toBe('no-store')
    // And without a session it is 401 as for every other route under the prefix.
    expect((await f.raw({ path: SW_SCRIPT, headers: { cookie: undefined } })).status).toBe(401)
  })

  it('checks Origin and Sec-Fetch-Site before all three HTTP route branches', async () => {
    f = await startProxyFixture(undefined, { internal: { listListeners: () => { throw new Error('unexpected discovery') } } })
    for (const path of [f.target(), SERVICES_ROUTE, SW_SCRIPT]) {
      for (const headers of [
        { origin: `http://localhost:${String(f.harness.port)}` },
        { origin: 'null' },
        { 'sec-fetch-site': 'cross-site', origin: f.harness.origin },
        { 'sec-fetch-site': 'same-site', origin: undefined },
        { 'sec-fetch-site': undefined, origin: f.harness.origin },
      ]) {
        expect((await f.raw({ path, headers })).status).toBe(403)
      }
      expect((await f.raw({ path, headers: { cookie: undefined, 'sec-fetch-site': 'same-site' } })).status).toBe(401)
    }
    expect(f.upstream.connections).toBe(0)
    expect((await f.get('/', { headers: { origin: f.harness.origin } })).status).toBe(200)
  })

  it('preserves authentication 503 for HTTP and WebSocket without contacting the target', async () => {
    let discoveries = 0
    f = await startProxyFixture(undefined, { internal: { listListeners() { discoveries += 1; return Promise.resolve([]) } } })
    const release = f.harness.connection!.authentication.register({
      authenticate() { throw new Error('fixture authentication failure') },
    })
    try {
      for (const path of [f.target(), SERVICES_ROUTE, SW_SCRIPT]) {
        const unavailable = await f.raw({ path, headers: { cookie: undefined, 'sec-fetch-site': undefined } })
        expect(unavailable.status).toBe(503)
        expect(unavailable.headers['cache-control']).toBe('no-store')
        expect(unavailable.text()).toBe('authentication unavailable')
      }
      const path = `${WS_ROUTE}?fam=p&port=${String(f.upstream.port)}&path=%2Fecho`
      expect(await f.harness.upgrade({ path, headers: { origin: f.harness.origin } })).toMatchObject({
        kind: 'response', status: 503, headers: { 'cache-control': 'no-store' },
      })
      expect(discoveries).toBe(0)
      expect(f.upstream.connections).toBe(0)
    } finally {
      await release()
    }
    expect((await f.get('/')).status).toBe(200)
  })

  it('keeps the DSH session Cookie and launch URL out of upstream headers and replies', async () => {
    f = await startProxyFixture()
    const entryUrl = process.env.DSHLS_RUNTIME_DIR === undefined
      ? `${f.harness.origin}/?token=fixture-only`
      : f.harness.entryUrl()
    const admitted = await f.get('/', { headers: { referer: entryUrl, origin: f.harness.origin, authorization: 'Bearer fixture-app' } })
    expect(admitted.status).toBe(200)
    expect(admitted.headers['set-cookie']).toBeUndefined()
    const received = f.upstream.requests[0]!.headers
    expect(received.cookie).toBeUndefined()
    expect(received.referer).toBe(`http://127.0.0.1:${String(f.upstream.port)}/`)
    expect(received.authorization).toBe('Bearer fixture-app')
    expect(received.origin).toBe(`http://127.0.0.1:${String(f.upstream.port)}`)
    const denied = await f.get('/', { headers: { referer: entryUrl, cookie: undefined } })
    expect(denied.status).toBe(401)
    expect(denied.text()).toBe('unauthorized')
    expect(denied.headers['set-cookie']).toBeUndefined()
    expect(f.upstream.requests).toHaveLength(1)
  })

  it('spec Scenario "缺少 Sec-Fetch-Site 被拒绝"', async () => {
    f = await startProxyFixture()
    const res = await f.get('/', { headers: { 'sec-fetch-site': undefined } })
    expect(res.status).toBe(403)
    expect(f.upstream.connections).toBe(0)
    await positiveControl(f.upstream)
    expect((await f.get('/')).status).toBe(200)
  })
})
