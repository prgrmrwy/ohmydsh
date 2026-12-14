import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-working-directory'
import { afterEach, expect, it } from 'vitest'
import { bindSource, saveOperation } from '../src/host/operation.js'
import { findOperationForSession, rememberBind } from '../src/host/policy.js'
import { recoverBindingSync } from '../src/host/recovery.js'
import { executeToolCall } from './support/tool-fixture.js'

// The CLI distribution has the experimental worktree tools and enforcing file backend.
// Load every runtime component from the same dependency graph.
const officialRoot = process.env.DSH_TEST_OFFICIAL_RUNTIME
  ? realpathSync(process.env.DSH_TEST_OFFICIAL_RUNTIME)
  : undefined
const runtime = createRequire(officialRoot ? join(officialRoot, 'package.json') : import.meta.url)
async function load(name: string) {
  const entry = runtime.resolve(`@deepseek-ai/${name}`)
  if (officialRoot && !entry.startsWith(join(officialRoot, 'node_modules') + sep)) {
    throw new Error(`Official runtime resolved ${name} outside its install: ${entry}`)
  }
  return import(pathToFileURL(entry).href)
}
const gitExec = promisify(execFile)
const cleanups: (() => Promise<unknown>)[] = []

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await gitExec('git', ['-c', `core.hooksPath=${join(cwd, '.fixture-hooks-disabled')}`, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  })).stdout
}

async function fixture() {
  const repo = await mkdtemp(join(await realpath(tmpdir()), 'ws-tool-dispatch-'))
  cleanups.push(() => rm(repo, { recursive: true, force: true }))
  await git(repo, 'init', '-b', 'main', '--template=')
  await writeFile(join(repo, 'tracked.txt'), 'before\n')
  await git(repo, 'add', 'tracked.txt')
  await git(repo, '-c', 'user.name=Worktree Test', '-c', 'user.email=worktree@example.invalid', 'commit', '-m', 'fixture')
  const worktree = join(repo, '.worktrees', 'managed')
  const taskBranch = 'ws/managed'
  await git(repo, 'worktree', 'add', '-b', taskBranch, worktree, 'main')
  const gitCommonDir = join(repo, '.git')
  const operationId = 'operation-tool-dispatch'
  const sourceSessionId = 'bound-tool-dispatch'
  const time = new Date().toISOString()
  await saveOperation({
    schemaVersion: 2, operationId, repoRoot: repo, gitCommonDir, baseRef: 'main',
    baseCommit: (await git(repo, 'rev-parse', 'HEAD')).trim(), taskBranch, worktreePath: worktree,
    taskHash: 'fixture', dependencyMode: 'lean', dshHome: join(gitCommonDir, 'ws', 'test-home'),
    phase: 'prepared', createdAt: time, updatedAt: time,
  })
  expect(await bindSource({ operationId, repoPath: repo, sourceSessionId })).toEqual({ sourceSessionId, state: 'bound' })
  const recovered = recoverBindingSync(repo, sourceSessionId)
  expect(recovered).toMatchObject({ valid: true, operation: { operationId, worktreePath: worktree, taskBranch } })

  const { Context: Root } = await load('cordis')
  const { SessionId } = await load('dsh-session')
  const { ToolCallId } = await load('dsh-llm')
  const ctx: Context = new Root()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin((await load('dsh-llm')).default)
  await ctx.plugin((await load('dsh-session-store')).default)
  await ctx.plugin((await load('dsh-session-data-persisted')).default)
  await ctx.plugin((await load('dsh-system-prompt')).default, { persona: '' })
  await ctx.plugin((await load('dsh-tools')).default)
  await ctx.plugin(await load('dsh-tool-registry-native'))
  await ctx.plugin((await load('dsh-session-projection')).default)
  await ctx.plugin((await load('dsh-agent')).default)
  await ctx.plugin((await load('dsh-agent-loop')).default, { agents: null })
  await ctx.plugin((await load('dsh-working-directory')).default, { defaultDirectory: repo })
  if (officialRoot) {
    await ctx.plugin((await load('dsh-sandbox-policy')).default, { mode: 'danger-full-access' })
    await ctx.plugin((await load('dsh-fs-sandbox')).default, { cwd: repo })
    await ctx.plugin((await load('dsh-subprocess-local')).default)
    await ctx.plugin((await load('dsh-sandbox-local')).default)
    await ctx.plugin((await load('dsh-experimental-worktree')).default, { directory: '.worktrees' })
    await ctx.plugin(await load('dsh-experimental-tool-worktree'))
  } else {
    await ctx.plugin((await load('dsh-fs-local')).default, { cwd: repo })
  }
  await ctx.plugin(await load('dsh-tool-fs'))

  const createAgent = async (id: string) => (await ctx.agents.create({
    sessionId: SessionId(id),
    meta: { cwd: repo },
    agentOptions: { provider: 'fixture', model: 'unused' },
  })).agent
  const agent = await createAgent(sourceSessionId)
  rememberBind(ctx, sourceSessionId, recovered!.operation)
  cleanups.push(async () => { rememberBind(ctx, sourceSessionId, undefined) })
  expect(findOperationForSession(agent)).toEqual(recovered!.operation)
  expect(ctx.workingDirectory.get(agent.session)).toBe(repo)

  let sequence = 0
  const execute = (name: string, args: Record<string, unknown>, caller: Agent = agent) => executeToolCall(ctx, {
    name, arguments: args, agent: caller, callId: ToolCallId(`ws-tool-${++sequence}`) as ToolCallId,
    signal: AbortSignal.timeout(5_000),
  })
  const snapshot = () => Promise.all([
    git(repo, 'status', '--porcelain', '--untracked-files=all'),
    git(repo, 'diff', 'HEAD'),
    git(worktree, 'status', '--porcelain', '--untracked-files=all'),
    git(worktree, 'diff', 'HEAD'),
    git(repo, 'worktree', 'list', '--porcelain'),
    git(repo, 'for-each-ref', 'refs/heads'),
  ])
  return { repo, worktree, ctx, agent, createAgent, execute, snapshot }
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function patch(...body: string[]) {
  return { input: ['*** Begin Patch', ...body, '*** End Patch'].join('\n') }
}

function expectDenial(result: Awaited<ReturnType<typeof executeToolCall>>, reason: RegExp) {
  expect(result).toMatchObject({ isError: true, error: { message: expect.stringMatching(reason) } })
}

it('dispatches an absolute internal add and move through the real apply_patch tool', async () => {
  const { repo, worktree, execute } = await fixture()
  const added = join(worktree, 'added.txt')
  const moved = join(worktree, 'moved.txt')
  const result = await execute('apply_patch', patch(
    `*** Add File: ${added}`, '+added',
    `*** Update File: ${join(worktree, 'tracked.txt')}`, `*** Move to: ${moved}`, '@@', '-before', '+after',
  ))
  expect(result).toMatchObject({ isError: false })
  await expect(readFile(added, 'utf8')).resolves.toBe('added\n')
  await expect(readFile(moved, 'utf8')).resolves.toBe('after\n')
  await expect(readFile(join(worktree, 'tracked.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(join(repo, 'tracked.txt'), 'utf8')).resolves.toBe('before\n')
})

it('rejects every out-of-root patch target before changing either checkout', async () => {
  const { repo, worktree, execute, snapshot } = await fixture()
  const inside = join(worktree, 'tracked.txt')
  const outside = join(repo, 'tracked.txt')
  const link = join(worktree, 'outside-link')
  await symlink(repo, link, 'dir')
  const before = await snapshot()
  const addInside = [`*** Add File: ${join(worktree, 'must-not-be-created.txt')}`, '+sentinel']
  const hunk = ['@@', '-before', '+after']
  const outsideRoot = /escapes the managed root|超出托管执行目录/
  const cases = [
    { input: patch(...addInside, `*** Update File: ${outside}`, ...hunk), reason: outsideRoot },
    { input: patch(...addInside, `*** Delete File: ${outside}`), reason: outsideRoot },
    { input: patch(`*** Update File: ${inside}`, `*** Move to: ${join(repo, 'moved.txt')}`, ...hunk), reason: outsideRoot },
    { input: patch(`*** Update File: ${join(link, 'tracked.txt')}`, ...hunk), reason: /resolved path .* escapes the managed root/ },
    { input: patch(`*** Update File: ${inside}`, `*** Move to: ${join(link, 'moved.txt')}`, ...hunk), reason: /resolved path .* escapes the managed root/ },
    { input: patch(...addInside, '*** Add File: relative.txt', '+sentinel'), reason: /relative paths|绝对路径/ },
  ]
  for (const { input, reason } of cases) {
    expectDenial(await execute('apply_patch', input), reason)
    expect(await snapshot()).toEqual(before)
  }
})

it('keeps the patch boundary after the official live cwd changes', async () => {
  const { repo, worktree, ctx, agent, execute, snapshot } = await fixture()
  await ctx.workingDirectory.set(agent, worktree)
  expect(agent.session.header.cwd).toBe(repo)
  expect(ctx.workingDirectory.get(agent.session)).toBe(worktree)
  const before = await snapshot()
  expectDenial(await execute('apply_patch', patch('*** Add File: relative.txt', '+sentinel')), /relative paths|绝对路径/)
  expectDenial(await execute('read', { file_path: join(repo, 'tracked.txt') }), /managed root|超出托管执行目录/)
  expect(await snapshot()).toEqual(before)
  expect(await execute('read', { file_path: join(worktree, 'tracked.txt') })).toMatchObject({ isError: false })
})

// Set DSH_TEST_OFFICIAL_RUNTIME to the official CLI installation root for these two cases.
it.skipIf(!officialRoot)('denies the official enter_worktree and exit_worktree tools without changing cwd or Git state', async () => {
  const { repo, worktree, ctx, agent, createAgent, execute, snapshot } = await fixture()
  const unbound = await createAgent('unbound-tool-dispatch')
  expect(await execute('enter_worktree', { name: 'managed' }, unbound)).toMatchObject({ isError: false })
  expect(ctx.workingDirectory.get(unbound.session)).toBe(worktree)
  expect(await execute('exit_worktree', {}, unbound)).toMatchObject({ isError: false })
  expect(ctx.workingDirectory.get(unbound.session)).toBe(repo)

  const before = await snapshot()
  const events = agent.session.snapshotEvents()
  expectDenial(await execute('enter_worktree', { name: 'managed' }), /切换会话工作目录/)
  expectDenial(await execute('enter_worktree', { name: 'unwanted-worktree', from: 'main' }), /切换会话工作目录/)
  expectDenial(await execute('exit_worktree', {}), /切换会话工作目录/)
  expect(ctx.workingDirectory.get(agent.session)).toBe(repo)
  expect(agent.session.snapshotEvents()).toEqual(events)
  expect(await snapshot()).toEqual(before)
})

it.skipIf(!officialRoot)('lets the official read-only sandbox deny an otherwise valid internal patch', async () => {
  const { worktree, agent, execute, snapshot } = await fixture()
  const { setSandboxMode } = await load('dsh-sandbox-policy')
  await setSandboxMode(agent.session, 'read-only')
  const target = join(worktree, 'tracked.txt')
  const before = await snapshot()
  const result = await execute('apply_patch', patch(`*** Update File: ${target}`, '@@', '-before', '+after'))
  expectDenial(result, /\[sandbox: file access denied under read-only mode\]/)
  expect(await snapshot()).toEqual(before)
  await expect(readFile(target, 'utf8')).resolves.toBe('before\n')
  expect(await execute('read', { file_path: target })).toMatchObject({ isError: false })
})
