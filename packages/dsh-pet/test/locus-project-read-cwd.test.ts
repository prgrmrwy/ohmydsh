import { Context } from '@deepseek-ai/cordis'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import Llm, { type ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Query from '@deepseek-ai/dsh-session-query'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { installLocusProjectReadGuard, LOCUS_PROJECT_READ_DENIAL } from '../src/host/locus/project-read-guard.js'
import { installNativeTools } from './support/native-tools.js'
import { runTool } from './support/tool-call.js'

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function world() {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pet-project-cwd-'))
  cleanups.push(() => rm(root, { force: true, recursive: true }))
  const project = join(root, 'project')
  const cwd = join(project, 'subdir')
  const outside = join(root, 'outside')
  const privateRoot = join(root, 'private')
  const petCwd = join(privateRoot, 'pet-workspace')
  await Promise.all([mkdir(cwd, { recursive: true }), mkdir(outside), mkdir(petCwd, { recursive: true })])
  await Promise.all([
    writeFile(join(cwd, 'marker.txt'), 'PROJECT_MARKER'),
    writeFile(join(outside, 'marker.txt'), 'OUTSIDE_MARKER'),
    writeFile(join(petCwd, 'marker.txt'), 'PRIVATE_MARKER'),
  ])
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(Llm)
  await ctx.plugin(SessionStore)
  await ctx.plugin(Persistence, { root: join(root, 'sessions') })
  await installNativeTools(ctx)
  await ctx.plugin(Query)
  await ctx.plugin(FsLocal, { cwd: petCwd })
  await ctx.plugin(WorkingDirectory, { defaultDirectory: petCwd })
  await ctx.plugin(Agents)
  await ctx.plugin(Loop, { agents: null, maxParallelToolCalls: 1 })
  await ctx.plugin(ToolFs, { read: true, readImage: false, write: false, edit: false, applyPatch: false })

  let beforeDispatch: (() => Promise<void>) | undefined
  ctx.on('tools/execute', async (_exec, next) => {
    await beforeDispatch?.()
    return next()
  })
  const bodies: string[] = []
  for (const name of ['glob', 'grep', 'read_image']) {
    ctx.tools.register(defineTool({
      name,
      description: 'Probe the real official working-directory service at dispatch.',
      parameters: {},
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value as string }] },
      async execute(_args, exec) {
        bodies.push(name)
        return ctx.workingDirectory.ensure(exec.agent!, exec.signal)
      },
    }))
  }

  const { agent } = await ctx.agents.create({
    sessionId: SessionId('pet-project-reader'),
    meta: { cwd: petCwd },
    agentOptions: { provider: 'synthetic', model: 'text' },
  })
  installLocusProjectReadGuard(agent.ctx, {
    childCwd: petCwd, parentCwd: petCwd, workspaceRoot: petCwd, projectRoot: project, deniedRoots: [privateRoot],
  })
  let sequence = 0
  const execute = (name: string, args: unknown) => runTool(ctx, {
    agent, name, arguments: args, callId: `${name}-${++sequence}` as ToolCallId, signal: new AbortController().signal,
  })
  async function deny(name: string, args: unknown) {
    const before = bodies.length
    const result = await execute(name, args)
    expect(result.isError, name).toBe(true)
    expect(JSON.stringify(result)).toContain(LOCUS_PROJECT_READ_DENIAL)
    expect(bodies, name).toHaveLength(before)
  }
  return {
    ctx, agent, cwd, outside, petCwd, bodies, execute, deny,
    setBeforeDispatch(fn: () => Promise<void>) { beforeDispatch = fn },
  }
}

it('uses the official live cwd rather than the immutable header and keeps explicit project reads available', async () => {
  const w = await world()
  expect(w.agent.session.header.cwd).toBe(w.petCwd)
  await w.deny('glob', { pattern: '*' })
  await w.deny('read', { file_path: 'marker.txt' })
  expect(JSON.stringify(await w.execute('read', { file_path: join(w.cwd, 'marker.txt') }))).toContain('PROJECT_MARKER')

  await w.ctx.workingDirectory.set(w.agent, w.cwd)
  expect(w.agent.session.header.cwd).toBe(w.petCwd)
  await symlink(join(w.cwd, 'marker.txt'), join(w.cwd, 'inside.txt'), 'file')
  expect(JSON.stringify(await w.execute('read', { file_path: 'inside.txt' }))).toContain('PROJECT_MARKER')
  for (const [name, args] of [['glob', { pattern: '*' }], ['grep', { pattern: 'MARKER' }], ['read_image', { file_path: 'marker.txt' }]] as const) {
    expect(await w.execute(name, args)).toMatchObject({ isError: false, content: [{ type: 'text', text: w.cwd }] })
  }
  expect(w.bodies).toEqual(['glob', 'grep', 'read_image'])

  await w.ctx.workingDirectory.set(w.agent, w.outside)
  await w.deny('grep', { pattern: 'MARKER' })
  await w.deny('glob', { pattern: '*', path: '.' })
  await w.deny('read', { file_path: 'marker.txt' })
  await w.deny('read_image', { file_path: 'marker.txt' })
})

it('denies before dispatch when official ensure recovers a removed cwd to the private header directory', async () => {
  const w = await world()
  await w.ctx.workingDirectory.set(w.agent, w.cwd)
  await rm(w.cwd, { recursive: true })
  expect(w.ctx.workingDirectory.get(w.agent.session)).toBe(w.cwd)
  await w.deny('grep', { pattern: 'MARKER' })
  expect(w.ctx.workingDirectory.get(w.agent.session)).toBe(w.petCwd)
})

it('revalidates the target and cwd immediately before dispatch', async () => {
  const w = await world()
  await w.ctx.workingDirectory.set(w.agent, w.cwd)
  const path = join(w.cwd, 'marker.txt')
  w.setBeforeDispatch(async () => {
    await rm(path)
    await symlink(join(w.outside, 'marker.txt'), path)
  })
  await w.deny('grep', { path, pattern: 'MARKER' })

  w.setBeforeDispatch(async () => { await w.ctx.workingDirectory.set(w.agent, w.petCwd) })
  await w.deny('glob', { pattern: '*' })
})

it('withholds a fallback selected inside the read body before any file observation', async () => {
  const w = await world()
  await w.ctx.workingDirectory.set(w.agent, w.cwd)
  let accesses = 0
  let observations = 0
  w.ctx.on('working-directory/access', async ({ agent, path }, next) => {
    if (agent === w.agent && path === null && ++accesses === 2) await rm(w.cwd, { recursive: true })
    return next()
  })
  w.ctx.on('fs/observed', () => { observations += 1 })

  await w.deny('read', { file_path: 'marker.txt' })
  expect(accesses).toBe(2)
  expect(w.ctx.workingDirectory.get(w.agent.session)).toBe(w.petCwd)
  expect(observations).toBe(0)
})

it('checks physical parent traversal and denies links into the Pet runtime', async () => {
  const w = await world()
  const target = join(w.outside, 'nested')
  await mkdir(target)
  const link = join(w.cwd, 'link')
  await symlink(target, link, 'dir')
  await symlink(join(w.petCwd, 'marker.txt'), join(w.cwd, 'private.txt'), 'file')
  await w.ctx.workingDirectory.set(w.agent, w.cwd)
  await w.deny('read', { file_path: `link${sep}..${sep}marker.txt` })
  await w.deny('grep', { pattern: 'MARKER', path: `${link}${sep}..${sep}marker.txt` })
  await w.deny('read_image', { file_path: 'private.txt' })
})
