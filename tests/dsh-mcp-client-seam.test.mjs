import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const server = new URL('./fixtures/mock-typed-mcp-server.mjs', import.meta.url)
const root = process.env.DSH_TEST_OFFICIAL_RUNTIME
if (root !== undefined) assert.ok(path.isAbsolute(root), 'DSH_TEST_OFFICIAL_RUNTIME must be absolute')
const require = createRequire(root ? path.join(root, 'package.json') : import.meta.url)

function resolve(name) {
  const id = `@deepseek-ai/${name}`
  const entry = require.resolve(id)
  if (root && !entry.startsWith(path.join(root, 'node_modules') + path.sep)) throw new Error(`outside runtime: ${id}`)
  return entry
}

const load = name => import(pathToFileURL(resolve(name)))

async function harness(t) {
  if (root === undefined) {
    try { require.resolve('@deepseek-ai/dsh-mcp-client') } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error
      t.skip('set DSH_TEST_OFFICIAL_RUNTIME to a complete official DSH installation')
      return
    }
  }
  for (const id of root ? ['dsh', 'dsh-mcp-client'] : ['dsh-mcp-client']) {
    const manifest = resolve(`${id}/package.json`)
    assert.equal(JSON.parse(readFileSync(manifest, 'utf8')).version, '0.3.0-rc.1')
  }
  const { Context } = await load('cordis')
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  for (const name of ['dsh-session-data-persisted', 'dsh-session-projection', 'dsh-system-prompt', 'dsh-tools']) {
    await ctx.plugin((await load(name)).default)
  }
  await ctx.plugin(await load('dsh-tool-registry-native'))
  const bridge = await ctx.plugin(await load('dsh-mcp-client'), {
    transport: 'stdio',
    serverName: 'mock',
    command: process.execPath,
    args: [fileURLToPath(server)],
    env: {},
    cwd: '',
    toolCallTimeoutMs: 2_000,
    failOnStartupError: true,
    reconnect: { enabled: false, initialDelayMs: 10, maxDelayMs: 10, maxAttempts: 1 },
  })
  return { tools: ctx.tools, bridge }
}

const name = 'mcp__mock__typed_decide'

test('real DSH MCP bridge exposes a typed tool and dispatches it', async t => {
  const host = await harness(t)
  if (!host) return
  const schema = host.tools.getAll().find(tool => tool.name === name)
  assert.ok(schema)
  assert.deepEqual(schema.parameters.required, ['candidate'])
  const { results } = await host.tools.execute({
    calls: [{ type: 'tool_call', id: 'call-mock-1', name, arguments: JSON.stringify({ candidate: 'anvil' }) }],
    signal: new AbortController().signal,
  })
  assert.equal(results.length, 1)
  const [{ callId, result }] = results
  assert.equal(callId, 'call-mock-1')
  assert.equal(result.isError, false)
  assert.deepEqual(result.value.structuredContent, { selected: 'anvil', confidence: 0.99 })
})

test('disposing the real bridge unregisters the MCP tool', async t => {
  const host = await harness(t)
  if (!host) return
  const registered = () => host.tools.getAll().some(tool => tool.name === name)
  assert.equal(registered(), true)
  await host.bridge.dispose()
  assert.equal(registered(), false)
})
