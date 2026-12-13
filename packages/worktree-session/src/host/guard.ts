import type { Agent } from '@deepseek-ai/dsh-agent'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import { isAbsolute, normalize, relative, sep } from 'node:path'
import type { OperationRecord } from '../wire.js'
import { bindingOf } from '../wire.js'
import { confinePath, firstPathOf } from './containment.js'

/** Exact audited argument contracts for the pinned DSH tool surface. */
export interface ToolContract {
  kind: 'bash' | 'paths' | 'patch' | 'search' | 'delegation' | 'maintenance' | 'non-local' | 'inquiry'
  pathFields: readonly string[]
  requiredAbsolute: boolean
}

/**
 * Installed rc.7 contracts. This table is deliberately exported for inventory
 * tests and upgrade review: a schema/name change must fail tests before release.
 */
export const TOOL_CONTRACTS: Readonly<Record<string, ToolContract>> = Object.freeze({
  bash: { kind: 'bash', pathFields: ['workdir'], requiredAbsolute: true },
  read: { kind: 'paths', pathFields: ['file_path'], requiredAbsolute: true },
  read_image: { kind: 'paths', pathFields: ['file_path'], requiredAbsolute: true },
  edit: { kind: 'paths', pathFields: ['file_path'], requiredAbsolute: true },
  write: { kind: 'paths', pathFields: ['file_path'], requiredAbsolute: true },
  // dsh-tool-fs apply_patch: the only argument `input` is Codex patch text whose
  // file headers carry Session-cwd-relative paths. Targets are extracted by
  // patchTargetsOf and must all be absolute paths inside the managed root.
  apply_patch: { kind: 'patch', pathFields: ['input'], requiredAbsolute: true },
  glob: { kind: 'search', pathFields: ['path'], requiredAbsolute: true },
  grep: { kind: 'search', pathFields: ['path'], requiredAbsolute: true },
  subagent: { kind: 'delegation', pathFields: [], requiredAbsolute: false },
  send_message: { kind: 'delegation', pathFields: [], requiredAbsolute: false },
  ws: { kind: 'maintenance', pathFields: ['path'], requiredAbsolute: true },
  // Pet inquiry/tools.ts: target is a caller-bound collaborator reference, not
  // a filesystem path. Pet still owns membership, generation and effect checks.
  // Unlike non-local tools, this may queue work and needs a valid live binding.
  pet_inquire: { kind: 'inquiry', pathFields: [], requiredAbsolute: false },
})

function lexicalWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))
}

function firstPathObject(args: unknown): Record<string, unknown> {
  return (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>
}

/** Codex patch file headers recognised by @deepseek-ai/dsh-fs-patch parsePatch. */
const PATCH_HEADERS = ['*** Add File: ', '*** Delete File: ', '*** Update File: ', '*** Move to: '] as const

/**
 * Superset scan of every target an official patch parse could touch. Each line is
 * trimmed of Unicode White_Space on both ends (the official parser trims at most
 * that much), so any real header is found; context lines that merely look like a
 * header are also collected, which can only over-deny. Returns undefined when the
 * arguments are not the audited `{ input: string }` shape.
 */
export function patchTargetsOf(args: unknown): string[] | undefined {
  const input = firstPathObject(args).input
  if (typeof input !== 'string') return undefined
  const targets: string[] = []
  for (const line of input.split(/\r?\n/u)) {
    const text = line.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
    const header = PATCH_HEADERS.find(prefix => text.startsWith(prefix))
    if (header !== undefined) targets.push(text.slice(header.length))
  }
  return targets
}

/** Session-cwd mutating worktree tools introduced after the audited surface. */
const WORKTREE_CWD_TOOLS = new Set(['enter_worktree', 'exit_worktree', 'create_worktree'])

/**
 * Pure synchronous fail-closed check for a bound Worktree Session. Returns a
 * denial reason, or undefined to let the call continue to existing policy.
 */
export function checkTool({ name, args }: { name: string; args: unknown }, operation: OperationRecord, validationFailure?: string, continuableDelegationTools: readonly string[] = []): string | undefined {
  const binding = bindingOf(operation)
  if (binding === undefined || binding.mode !== 'source-session') return undefined
  if (binding.state === 'cleaned') return `Worktree Session ${operation.operationId} 已清理；禁止继续操作旧执行目录`
  const contract = TOOL_CONTRACTS[name]
  if (validationFailure !== undefined && (contract === undefined || contract.kind !== 'non-local')) return `Worktree Session 绑定校验失败，已禁止本地工具：${validationFailure}`
  if (contract === undefined) {
    // Moving the Session cwd would silently rebase relative paths and the
    // workspace-write boundary away from the managed root.
    if (WORKTREE_CWD_TOOLS.has(name)) return `Worktree Session 已绑定托管执行目录，禁止调用会切换会话工作目录的工具：${name}`
    // Known one-shot and unknown delegation providers cannot prove unpublished
    // child setup inheritance, so deny them explicitly.
    if (name.startsWith('subagent') || name === 'ralph' || name === 'workflow') return `Worktree Session 无法证明委派工具 ${name} 在首步前继承托管执行目录，已拒绝调用`
    // Unknown tools are unaffected unless their frozen arguments expose a path,
    // cwd/workdir, command, or child-execution capability. Such schema drift is
    // local-capability until audited and therefore fails closed.
    const object = firstPathObject(args)
    const suspicious = ['path', 'file_path', 'filePath', 'cwd', 'workdir', 'command', 'root', 'directory', 'target'].some(key => key in object)
    return suspicious ? `Worktree Session 不支持未经审计的本地能力工具 contract：${name}` : undefined
  }
  if (contract.kind === 'inquiry') {
    // Fail closed on schema drift; do not turn a named-tool exception into a
    // path/command escape. Content and target authorization remain Pet's job.
    if (args === null || typeof args !== 'object' || Array.isArray(args)) return `Worktree Session 工具 contract 不匹配：${name}`
    const keys = Reflect.ownKeys(args)
    const fields = ['target', 'question', 'purpose']
    const valid = keys.length === fields.length && fields.every(key => {
      const property = Object.getOwnPropertyDescriptor(args, key)
      return property !== undefined && 'value' in property && typeof property.value === 'string'
    })
    return valid ? undefined : `Worktree Session 工具 contract 不匹配：${name}`
  }
  if (contract.kind === 'delegation') {
    if (name === 'send_message') return undefined
    // Foreground and background runs of an audited tool both create the child
    // through `agents.create` with `parentSession` set, so the `agent/created`
    // inheritance hook covers either mode before the first prompt.
    if (!continuableDelegationTools.includes(name)) return `Worktree Session 只允许 Host 配置已审计且可证明首步前继承策略的委派工具：${name}`
    return undefined
  }
  if (contract.kind === 'maintenance') return undefined
  const managedRoot = normalize(operation.worktreePath)

  if (contract.kind === 'bash') {
    const argsObject = firstPathObject(args)
    const workdir = typeof argsObject.workdir === 'string' ? argsObject.workdir : undefined
    if (workdir === undefined || workdir === '') return `bash 需要显式指定托管执行目录（worktree）内的 workdir：${managedRoot}`
    if (!isAbsolute(workdir)) return 'bash workdir 必须是托管执行目录内的绝对路径'
    const normalized = normalize(workdir)
    if (!lexicalWithin(managedRoot, normalized)) return `bash workdir ${normalized} 超出托管执行目录 ${managedRoot}`
    return undefined
  }

  if (contract.kind === 'search') {
    const path = firstPathOf(args)
    if (path === undefined) return 'worktree root policy 要求显式指定托管执行目录内的搜索根'
    if (!isAbsolute(path)) return `搜索工具必须使用托管执行目录内的绝对路径：${path}`
    if (!lexicalWithin(managedRoot, normalize(path))) return `搜索根 ${path} 超出托管执行目录 ${managedRoot}`
    return undefined
  }

  if (contract.kind === 'patch') {
    const targets = patchTargetsOf(args)
    if (targets === undefined) return `Worktree Session 工具 contract 不匹配：${name}`
    if (targets.length === 0) return `${name} 未声明任何文件目标；补丁中的每个文件路径都必须是托管执行目录内的绝对路径：${managedRoot}`
    for (const target of targets) {
      if (!isAbsolute(target)) return `${name} 的文件路径必须是托管执行目录内的绝对路径（相对路径会按源仓库解析）：${target}`
      if (!lexicalWithin(managedRoot, normalize(target))) return `${name} 文件目标 ${target} 超出托管执行目录 ${managedRoot}`
    }
    return undefined
  }

  // path-bearing tools (read/edit/write): all local targets must be inside the
  // managed root. Multi-target tools iterate their path-bearing fields.
  const argsObject = firstPathObject(args)
  for (const key of contract.pathFields) {
    const raw = argsObject[key]
    const entries = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : (typeof raw === 'string' ? [raw] : [])
    for (const entry of entries) {
      if (!isAbsolute(entry)) return `文件工具必须使用托管执行目录内的绝对路径：${entry}`
      if (!lexicalWithin(managedRoot, normalize(entry))) return `文件目标 ${entry} 超出托管执行目录 ${managedRoot}`
    }
  }
  return undefined
}

function auditedPaths(name: string, args: unknown): readonly string[] {
  const contract = TOOL_CONTRACTS[name]
  if (contract === undefined || contract.kind === 'delegation' || contract.kind === 'maintenance' || contract.kind === 'non-local') return []
  if (contract.kind === 'patch') return patchTargetsOf(args) ?? []
  const object = firstPathObject(args)
  return contract.pathFields.flatMap(field => {
    const raw = object[field]
    if (typeof raw === 'string') return [raw]
    return Array.isArray(raw) ? raw.filter((value): value is string => typeof value === 'string') : []
  })
}

/** Physical canonical gate for symlinked ancestors and non-existent outputs. */
export async function physicalDecision(exec: Pick<ToolExecution, 'name' | 'arguments'>, operation: OperationRecord): Promise<PreToolDecision> {
  if (bindingOf(operation)?.state === 'cleaned') return { kind: 'allow' } // monotonic guard owns the stable terminal denial
  const contract = TOOL_CONTRACTS[exec.name]
  if (contract === undefined || contract.kind === 'delegation' || contract.kind === 'non-local') return { kind: 'allow' }
  for (const path of auditedPaths(exec.name, exec.arguments)) {
    const result = await confinePath(operation.worktreePath, path, { requireAbsolute: contract.requiredAbsolute })
    if (!result.allowed) return { kind: 'deny', reason: result.reason }
  }
  return { kind: 'allow' }
}

/** Install synchronous contract guard plus asynchronous physical containment. */
export function installGuard(agent: Agent, operation: OperationRecord, validationFailure?: string, continuableDelegationTools: readonly string[] = []): () => void {
  const disposeGuard = agent.ctx.tools.guard((exec: ToolExecution) => checkTool({ name: exec.name, args: exec.arguments }, operation, validationFailure, continuableDelegationTools))
  const disposePhysical = agent.ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await physicalDecision(exec, operation)
    return decision.kind === 'allow' ? next() : decision
  })
  return () => { disposePhysical(); disposeGuard() }
}

export { confinePath, firstPathOf } from './containment.js'
