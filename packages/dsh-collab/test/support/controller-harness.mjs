import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { cp, mkdtemp, symlink, writeFile } from 'node:fs/promises'

// Test runners choose exactly ONE isolated runtime graph for the whole process.
const deps = createRequire(process.env.DSH_COLLAB_DEPENDENCY_ROOT
  ? join(process.env.DSH_COLLAB_DEPENDENCY_ROOT, 'package.json')
  : import.meta.url)
const runtimeModules = join(dirname(deps.resolve('@deepseek-ai/dsh-session/package.json')), '../..')
export function moduleUrl(name) { return pathToFileURL(deps.resolve(`@deepseek-ai/${name}`)).href }

export async function consumerPlugin(root) {
  const deployment = await mkdtemp(join(root, 'deployment-'))
  await cp(new URL('../../lib/', import.meta.url), join(deployment, 'lib'), { recursive: true })
  await writeFile(join(deployment, 'package.json'), '{"type":"module"}')
  await symlink(runtimeModules, join(deployment, 'node_modules'), 'dir')
  return import(pathToFileURL(join(deployment, 'lib', 'index.js')).href)
}
export async function moduleOf(name) { return import(moduleUrl(name)) }
const { Context } = await moduleOf('cordis')
const { default: Loader } = await moduleOf('cordis-plugin-loader')
const { default: LlmRuntime, LlmAdapter, ToolCallId } = await moduleOf('dsh-llm')

class Scripted extends LlmAdapter {
  requests = []
  nextTool
  barrier
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream(options) {
    this.requests.push(options)
    if (this.barrier) { const barrier = this.barrier; this.barrier = undefined; barrier.entered(); await barrier.wait }
    if (this.nextTool) {
      const tool = this.nextTool
      const name = typeof tool === 'string' ? tool : tool.name
      const args = typeof tool === 'string' ? '{}' : JSON.stringify(tool.arguments)
      this.nextTool = undefined
      const id = ToolCallId('approval-probe')
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'component-only' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'component-only' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
async function install(ctx, name, config = {}) {
  const mod = await moduleOf(name)
  const fiber = ctx.plugin(mod.default ?? mod, config)
  await fiber.inertia
}
export async function executeTool(ctx, { callId, name, arguments: args, agent, signal }) {
  const { results } = await ctx.tools.execute({
    calls: [{ type: 'tool-call', id: ToolCallId(callId), name, arguments: JSON.stringify(args) }], agent, signal,
  })
  return results[0].result
}

export async function controller(root, onCreated, { legacy = false } = {}) {
  const ctx = new Context()
  try {
    await ctx.plugin(Loader, { baseUrl: pathToFileURL(`${root}/`).href })
    await ctx.plugin(LlmRuntime)
    await install(ctx, legacy ? 'dsh-session' : 'dsh-session-store')
    await install(ctx, 'dsh-session-projection')
    await install(ctx, 'dsh-system-prompt', { persona: '' })
    for (const name of ['dsh-tools', 'dsh-agent']) await install(ctx, name)
    await install(ctx, 'dsh-session-persistence-jsonl', { root: join(root, 'sessions'), compression: 'none' })
    if (!legacy) {
      await install(ctx, 'dsh-session-data-persisted')
      await install(ctx, 'dsh-tool-registry-native')
    }
    await install(ctx, 'dsh-agent-loop', legacy ? { agents: [] } : {})
    assert.ok(ctx.agentLoop, 'real AgentLoop was activated')
    const adapter = new Scripted()
    ctx.llm.registerAdapter(['scripted'], adapter)
    await install(ctx, 'dsh-agent-default-model', { provider: 'scripted', model: 'scripted' })
    await install(ctx, 'dsh-typert-registry')
    await install(ctx, 'dsh-commands')
    await install(ctx, 'dsh-credentials-local', { dshHome: root, watch: false })
    await install(ctx, 'dsh-client-connection')
    await install(ctx, 'dsh-attachment-local', { dshHome: root })
    await install(ctx, 'dsh-client-file-upload')
    await install(ctx, 'dsh-sandbox-policy', { mode: 'danger-full-access', workspaceRoot: root })
    await install(ctx, 'dsh-fs-sandbox', { cwd: root })
    if (!legacy) await install(ctx, 'dsh-working-directory', { defaultDirectory: root })
    await install(ctx, 'dsh-user-approval', { policy: 'ask' })
    await install(ctx, 'dsh-tool-fs')
    await install(ctx, 'dsh-subprocess-local')
    await install(ctx, 'dsh-sandbox-local')
    await install(ctx, 'dsh-bash-sandbox')
    await install(ctx, 'dsh-jobs-local')
    await install(ctx, 'dsh-shell-env')
    await install(ctx, 'dsh-tool-bash')
    await install(ctx, 'dsh-session-query')
    await install(ctx, 'dsh-storage')
    await install(ctx, 'dsh-storage-sqlite', { path: join(root, 'state.sqlite') })
    await install(ctx, 'dsh-storage-domain', { backend: 'sqlite' })
    await install(ctx, 'dsh-workspace')
    await install(ctx, 'dsh-agent-preset-registry', { default: 'P1' })
    if (!legacy) {
      await install(ctx, 'dsh-api-remote-access')
      await install(ctx, 'dsh-api-gateway')
    }
    await install(ctx, 'dsh-api-session-controller', legacy ? { nativeOpen: false } : {})
    if (!legacy) {
      await install(ctx, 'dsh-subagent')
      await install(ctx, 'dsh-subagent-spawn-in-process')
    }
    assert.ok(ctx.sessionController, 'real SessionController was activated')
    ctx.componentAdapter = adapter
    if (onCreated) ctx.on('agent/created', onCreated)
    return ctx
  } catch (error) { await ctx.fiber.dispose(); throw error }
}
export async function presets(ctx) {
  for (const id of ['P1', 'P2']) await ctx.agentPresets.register({
    id, plugins: [{ name: new URL('./preset-sentinel.mjs', import.meta.url).href, config: { toolName: `sentinel_${id}` } }],
  })
}
