import type { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const runtime = process.env.DSH_TEST_OFFICIAL_RUNTIME
const fixtureCookie = 'pet-test-owner=fixture'

export async function installBrowserAuth(ctx: Context, trustedHosts: string[] = []): Promise<void> {
  await ctx.plugin(Connection, { trustedHosts })
  if (runtime === undefined) {
    // Only the credential for this test is synthetic. Connection checks the
    // real request and supplies its own Peer through WebServer admission.
    const owner = ctx.connection.createPeer({ principal: { kind: 'owner' } })
    ctx.connection.authentication.register({
      authenticate: ({ headers }) => {
        const cookie = headers instanceof Headers ? headers.get('cookie') : headers.cookie
        return cookie === fixtureCookie ? owner : undefined
      },
    })
    ctx.on('webserver/entry-url', (origin, entries) => {
      entries.push({ label: 'dsh web', url: `${origin}/?token=fixture`, open: true })
    })
    return
  }

  const requireRuntime = createRequire(join(runtime, 'package.json'))
  const token = await import(pathToFileURL(requireRuntime.resolve('@deepseek-ai/dsh-host-authentication-token')).href)
  const records = new Map<unknown, unknown>()
  ctx.provide('credentials', {
    readRecord: async (key: unknown) => records.get(key),
    async modifyRecord(key: unknown, mutate: (current: unknown) => Promise<unknown>) {
      const updated = await mutate(records.get(key))
      if (updated !== undefined) records.set(key, updated)
      return records.get(key)
    },
  })
  await ctx.plugin(token)
}

export async function browserCookie(entryUrl: string): Promise<string> {
  if (runtime === undefined) return fixtureCookie
  // No assertion prints the entry URL or the Cookie on failure.
  try {
    const login = await fetch(entryUrl, { redirect: 'manual' })
    await login.body?.cancel()
    const cookie = login.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
    const location = login.headers.get('location')
    if (login.status === 303 && location !== null && new URL(location, entryUrl).href === `${new URL(entryUrl).origin}/` && cookie) return cookie
  } catch { /* report the exchange without credentials below */ }
  throw new Error('Official Web entry did not redirect with a browser cookie')
}
