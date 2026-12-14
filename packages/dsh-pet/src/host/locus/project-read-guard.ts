/** Caller-bound physical-path guard for the four Locus project-read tools. */

import { AsyncLocalStorage } from 'node:async_hooks'
import { lstatSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { WorkingDirectoryService } from '@deepseek-ai/dsh-working-directory'

const PROJECT_READ_TOOLS = new Set(['read', 'read_image', 'glob', 'grep'])
export const LOCUS_PROJECT_READ_DENIAL = 'locus-project-read-outside-confirmed-workspace'

/**
 * The model-facing denial text: stable code first, then minimum guidance.
 *
 * The first line stays byte-stable so machine consumers (and the tests that pin
 * the denial) can still match on the code alone. Everything after it is for the
 * model and local diagnosis only: the delivery prompt never tells the model to
 * quote it, and the managed outbound never appends it to a business body.
 *
 * @param allowedRoot - The one root this child may read.
 * @returns the denial reason shown to the caller.
 */
export function locusProjectReadDenialReason(allowedRoot: string): string {
  return [
    LOCUS_PROJECT_READ_DENIAL,
    '拒绝原因：无法确认该请求只读取已授权的项目路径，本次未读取任何内容。',
    `- 允许根：${allowedRoot}。工作目录无法确认时，请显式提供该根下的绝对路径。`,
    '- 需要其它项目路径时：请所有者核对并确认入口绑定的来源项目；不要改用其它工具、其它路径或未授权根绕过本限制。',
    '- DSH/Pet 私有状态目录始终禁止读取，不能通过确认路径放行。',
  ].join('\n')
}

/** The Pet-owned roots that supply the guard's denylist. */
export interface LocusDeniedRootInput {
  /** Active DSH home; also the parent of the DSH attachment store. */
  readonly dshHome: string
  /** Pet's own state root, which contains the media spool. */
  readonly stateRoot: string
}

/**
 * The runtime roots a safe child must never read.
 *
 * Exported rather than inlined at the install site so the production denylist
 * and the tests that pin it cannot drift: `mediaSpoolRoot` is a descendant of
 * `stateRoot`, so covering these three roots is what makes the spool — the only
 * place a media download may touch disk — unreadable to a child.
 * @param paths - Resolved Pet runtime paths.
 * @returns absolute denied roots, in stable order.
 */
export function locusDeniedRoots(paths: LocusDeniedRootInput): string[] {
  return [paths.dshHome, paths.stateRoot, join(paths.dshHome, 'attachments')]
}

export interface LocusProjectReadGuardInput {
  /** Exact child Session cwd, read by the Host rather than supplied by the model. */
  readonly childCwd: string
  /** Exact parent Session cwd, read by the Host rather than supplied by the model. */
  readonly parentCwd: string
  /** Sandbox-policy workspace root resolved for the exact child Session. */
  readonly workspaceRoot: string
  /** Canonicalized work-project root from the durable entry, never model input. */
  readonly projectRoot: string
  readonly deniedRoots: readonly string[]
}

function canonicalExistingDirectory(path: string): string {
  if (!isAbsolute(path)) throw new Error('project-read root must be absolute')
  const canonical = realpathSync.native(path)
  if (!statSync(canonical).isDirectory()) throw new Error('project-read root must be a directory')
  return canonical
}

function physicallyContained(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/**
 * Physical location a not-yet-created path would occupy: the realpath of its
 * nearest existing ancestor plus the missing suffix. Returns undefined when the
 * path itself is present in any form (including a dangling symlink, which
 * `lstat` sees but `realpath` cannot follow) or no ancestor resolves.
 */
function prospectivePhysicalPath(path: string): string | undefined {
  try {
    lstatSync(path)
    return undefined // something (e.g. a dangling symlink) already occupies it
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return undefined
  }
  const suffix: string[] = []
  let current = resolve(path)
  for (;;) {
    const parent = dirname(current)
    suffix.unshift(basename(current))
    if (parent === current) return undefined
    current = parent
    try {
      lstatSync(current)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      return undefined
    }
    try {
      return join(realpathSync(current), ...suffix)
    } catch {
      return undefined // dangling symlink or unreadable ancestor
    }
  }
}

/**
 * Canonicalize the denylist. A denied root that does not exist yet is dropped
 * only when nothing occupies its path and its prospective PHYSICAL location
 * lies inside another denied root that does exist: that covering root then
 * refuses everything that is later created there. DSH 0.2 creates
 * `$DSH_HOME/attachments` lazily on first upload, so a fresh home has no store
 * while the DSH home that contains it is always present. A dangling symlink,
 * an unresolvable ancestor, or a location outside every existing denied root
 * still vetoes installation.
 */
function canonicalDeniedRoots(roots: readonly string[]): string[] {
  const existing: string[] = []
  const missing: string[] = []
  for (const root of roots) {
    if (!isAbsolute(root)) throw new Error('project-read root must be absolute')
    try {
      existing.push(canonicalExistingDirectory(root))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      missing.push(root)
    }
  }
  for (const root of missing) {
    const physical = prospectivePhysicalPath(root)
    const covered = physical !== undefined
      && existing.some(denied => denied !== physical && physicallyContained(denied, physical))
    if (!covered) throw new Error(`denied runtime root is missing and not physically covered by another denied root: ${root}`)
  }
  return existing
}

function requestedPath(exec: Readonly<ToolExecution>): string | undefined {
  if (exec.host !== undefined || typeof exec.arguments !== 'object' || exec.arguments === null) return undefined
  const args = exec.arguments as Record<string, unknown>
  const search = exec.name === 'glob' || exec.name === 'grep'
  const value = search ? args['path'] : args['file_path']
  if (search && value === undefined) return '.'
  if (typeof value !== 'string' || value.trim() === '') return undefined
  // Ripgrep treats `-` as stdin. The filesystem tools expand a leading `~`.
  if (search && value === '-') return undefined
  if (!search && (/^~(?:$|\/)/u.test(value) || (sep === '\\' && value.startsWith('~\\')))) return undefined
  if (sep === '\\' && /^(?:[\\/](?![\\/])|[a-z]:(?![\\/]))/iu.test(value)) return undefined
  return value
}

interface PathProof {
  readonly exec: Readonly<ToolExecution>
  readonly path: string
  cwd?: string
  target?: string
  observedCwd?: string
}

/** Install the early, final and dispatch checks on the exact child scope. */
export function installLocusProjectReadGuard(scope: Context, input: LocusProjectReadGuardInput): void {
  const childCwd = canonicalExistingDirectory(input.childCwd)
  if (childCwd !== canonicalExistingDirectory(input.parentCwd)
      || childCwd !== canonicalExistingDirectory(input.workspaceRoot)) {
    throw new Error('child, parent, and sandbox project roots do not agree')
  }
  const projectRoot = canonicalExistingDirectory(input.projectRoot)
  const deniedPaths = [...input.deniedRoots]
  const deniedRoots = canonicalDeniedRoots(deniedPaths)
  const overlapsProject = (root: string) => physicallyContained(root, projectRoot) || physicallyContained(projectRoot, root)
  if (deniedRoots.some(overlapsProject)) throw new Error('confirmed workspace overlaps or contains a denied runtime root')

  const tools = scope.get('tools')
  if (tools === undefined) throw new Error('locus project-read guard requires tools')
  const workingDirectory = () => scope.get('workingDirectory') as Pick<WorkingDirectoryService, 'get' | 'ensure'> | undefined
  const reason = locusProjectReadDenialReason(projectRoot)
  const proofs = new WeakMap<Readonly<ToolExecution>, PathProof>()
  const accessing = new AsyncLocalStorage<PathProof>()

  function authorizedTarget(path: string, cwd?: string): string | undefined {
    try {
      const absolute = isAbsolute(path)
      if (!absolute && (cwd === undefined || !physicallyContained(projectRoot, canonicalExistingDirectory(cwd)))) return undefined
      // Preserve link/.. until the OS resolves it. Reject ambiguous spellings
      // where a consumer's lexical normalization could select a different target.
      const requested = absolute ? path : `${cwd}${sep}${path}`
      const target = realpathSync.native(requested)
      const normalized = resolve(requested)
      if (normalized !== requested && realpathSync.native(normalized) !== target) return undefined
      if (!physicallyContained(projectRoot, target) || deniedRoots.some(root => physicallyContained(root, target))) return undefined
      // A private root may have been redirected since the guard was installed.
      return canonicalDeniedRoots(deniedPaths).some(overlapsProject) ? undefined : target
    } catch {
      return undefined
    }
  }

  function valid(proof: PathProof | undefined): proof is PathProof & { target: string } {
    if (proof?.target === undefined) return false
    try {
      // `get` can invalidate an ensure proof. It cannot produce one.
      const session = proof.exec.agent?.session
      const cwd = proof.cwd !== undefined && session !== undefined ? workingDirectory()?.get(session) : undefined
      return cwd === proof.cwd && authorizedTarget(proof.path, cwd) === proof.target
    } catch {
      return false
    }
  }

  scope.on('working-directory/access', async ({ agent, path }, next) => {
    const cwd = await next()
    const proof = accessing.getStore()
    if (path === null && proof !== undefined && proof.exec.agent === agent) {
      if (proof.target === undefined) proof.observedCwd = cwd
      else if ((proof.cwd !== undefined && proof.cwd !== cwd) || authorizedTarget(proof.path, proof.cwd) !== proof.target) {
        throw new Error(reason)
      }
    }
    return cwd
  }, { prepend: true })

  scope.on('tools/pre-execute', async (exec, next) => {
    if (!PROJECT_READ_TOOLS.has(exec.name)) return next()
    const path = requestedPath(exec)
    if (path === undefined) return { kind: 'deny', reason }
    const proof: PathProof = { exec, path }
    if (!isAbsolute(path)) {
      const { agent, signal } = exec
      if (agent === undefined) return { kind: 'deny', reason }
      try {
        const cwd = await accessing.run(proof, () => workingDirectory()?.ensure(agent, signal))
        // Require the official access event as well as the returned cwd. A runtime
        // without this seam can only safely authorize explicit absolute paths.
        if (cwd === undefined || cwd !== proof.observedCwd) return { kind: 'deny', reason }
        proof.cwd = cwd
      } catch {
        return { kind: 'deny', reason }
      }
    }
    const target = authorizedTarget(path, proof.cwd)
    if (target === undefined) return { kind: 'deny', reason }
    proof.target = target
    proofs.set(exec, proof)
    return next()
  })

  scope.effect(
    () => tools.guard(exec => PROJECT_READ_TOOLS.has(exec.name) && !valid(proofs.get(exec)) ? reason : undefined),
    'dsh-pet: locus canonical project-read guard',
  )

  scope.on('tools/execute', (exec, next) => {
    if (!PROJECT_READ_TOOLS.has(exec.name)) return next()
    const proof = proofs.get(exec)
    if (!valid(proof)) throw new Error(reason)
    // Each guarded tool calls ensure again in its body. Check the actual result
    // before returning it to the filesystem or search implementation.
    return accessing.run(proof, next)
  })
}
