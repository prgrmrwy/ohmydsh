import { hostTestRequire } from './host-runtime.js'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { Readable, Writable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import { expect, it } from 'vitest'
import { registerMemexChannel } from '../src/host/channel.js'
import { createHostEvalDispatch } from '../src/eval/host-plugin.js'

const graph = hostTestRequire()

it('EVAL-032 composition: valid operator cookie cannot bypass Origin/authority; denied requests never reach eval', async () => {
  // Load the same released Connection graph as the managed Host; no live credentials or listener.
  const cordis = await import(/* @vite-ignore */ pathToFileURL(graph.resolve('@deepseek-ai/cordis')).href)
  const connectionPlugin = await import(/* @vite-ignore */ pathToFileURL(graph.resolve('@deepseek-ai/dsh-client-connection')).href)
  const ctx: Context = new cordis.Context()
  const routes = new Map<string, WebRoute>()
  const calls: string[] = []
  const root = join(tmpdir(), `memex-connection-readonly-${randomUUID()}`)
  const defaultSelection = { provider: 'offline', model: 'daily-control' }
  let defaultReads = 0
  const origin = 'http://127.0.0.1:41271'
  const authority = new URL(origin).host
  const cookie = 'fixture-operator=offline'
  try {
    ctx.provide('webServer', { register: (route: WebRoute) => {
      routes.set(route.path, route)
      return () => { routes.delete(route.path) }
    } } as never)
    ctx.provide('agentDefaultModel' as never, { currentSelection: () => { defaultReads++; return defaultSelection } } as never)
    await ctx.plugin(connectionPlugin)
    const connection = ctx.get('connection') as HostConnectionHandle
    // The official carrier admits the request. The verifier supplies a synthetic authority-bound cookie.
    connection.authentication.register({ authenticate: request =>
      !(request.headers instanceof Headers) && request.headers.host === authority && request.headers.cookie === cookie
        ? connection.browserPeer : undefined })
    const fiber = ctx.plugin((child: Context) => {
      const dispatch = createHostEvalDispatch(child, root)
      registerMemexChannel(child, {
        config: () => ({ scopes: [] }),
        scopes: { list: () => [] } as never,
        evalDispatch: async (endpoint, payload, signal) => { calls.push(endpoint); return dispatch(endpoint, payload, signal) },
      })
    })
    await fiber.await()
    await expect.poll(() => routes.has('/dsh-memex')).toBe(true)
    const route = routes.get('/dsh-memex')!
    expect(route.auth).toBe('required')
    const send = async (headers: Record<string, string>, rpcId: string) => {
      const path = '/dsh-memex/eval/readDefaultModel'
      const requestHeaders = { host: authority, 'content-type': 'application/json', ...headers }
      const admission = ctx.bail('webserver/authorize', { method: 'POST', url: new URL(path, origin), headers: requestHeaders, transport: 'http' }, 'required')
      if (admission?.kind !== 'allow' || !admission.peer) return { status: admission?.kind === 'deny' ? admission.status : 503, body: '' }
      const body = JSON.stringify({ type: 'client-request', rpcId, method: 'eval/readDefaultModel', payload: {} })
      const request = Object.assign(Readable.from([Buffer.from(body)]), {
        method: 'POST', url: path, headers: requestHeaders,
      }) as IncomingMessage
      let status = 0
      const chunks: Buffer[] = []
      const response = Object.assign(new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done() } }), {
        writeHead(code: number) { status = code; return this },
      }) as never as ServerResponse
      await route.handler(request, response, admission.peer)
      return { status, body: Buffer.concat(chunks).toString('utf8') }
    }
    for (const [headers, expected] of [
      [{ origin }, 401],
      [{ cookie, origin: 'https://untrusted.invalid' }, 403],
      [{ cookie, origin: 'null' }, 403],
      [{ cookie, origin, 'sec-fetch-site': 'cross-site' }, 403],
      [{ cookie, host: 'untrusted.invalid:41271', origin: 'http://untrusted.invalid:41271' }, 403],
      [{ cookie, host: 'localhost:41271', origin: 'http://localhost:41271' }, 401],
    ] as const) {
      const denied = await send(headers, 'denied-control')
      expect(denied.status).toBe(expected)
      expect(calls).toEqual([])
      expect(defaultReads).toBe(0)
      expect(existsSync(root)).toBe(false)
    }
    const admitted = await send({ cookie, origin }, 'admitted-control')
    expect(admitted.status).toBe(200)
    expect(JSON.parse(admitted.body)).toMatchObject({ type: 'server-response', rpcId: 'admitted-control', result: { ok: true, value: defaultSelection } })
    expect(calls).toEqual(['eval/readDefaultModel'])
    expect(defaultReads).toBe(1)
    expect(defaultSelection).toEqual({ provider: 'offline', model: 'daily-control' })
    expect(existsSync(root)).toBe(false)
    await fiber.dispose()
    expect(routes.has('/dsh-memex')).toBe(false)
  } finally { await ctx.fiber.dispose() }
})
