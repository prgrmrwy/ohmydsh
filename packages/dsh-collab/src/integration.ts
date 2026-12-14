import type { Agent } from '@deepseek-ai/dsh-agent'
import { CollabError, principals, reduce, type CommitRecord, type SpaceState, type Binding, type ChannelProvider, type CollabService, type CommandContext, type CommandResult, type Member, type MemberKind, type Pointer, type Presence, type Progress, type Ext } from 'collab-kernel'
import type { CollabHost } from './host.js'
import type { Caller, SessionAccess } from './session-provider.js'
import { autoJoin, safeError } from './tools.js'
import { prepareWrite, stampedRead, stampKey, type Lookup, type StampView, type Subject } from './stamp.js'

/** Kernel mode format; the channel prefix is enforced per handle. */
const MODE = /^[a-z][a-z0-9-]{0,31}:[a-z][a-z0-9-]{0,31}$/
const PRESENCE: readonly Presence[] = ['reachable', 'unreachable', 'unknown']

/** What a managed member looks like to its integrator. */
export interface ManagedTarget { name: string; address: string }
/**
 * Integrator adapter. `resolveCaller` and `holds` are synchronous and must read
 * an in-memory projection the integrator already verified asynchronously.
 */
export interface IntegratorAdapter {
  claim(address: string): boolean | Promise<boolean>
  presence(target: ManagedTarget): Presence | Promise<Presence>
  deliver(target: ManagedTarget, pointer: Pointer): void | Promise<void>
  /** A managed caller must supply the direct parent ID from its verified binding. */
  resolveCaller(agent: Agent): string | { address: string; parentSessionId?: string; stamp?: Ext } | undefined
  holds(address: string): boolean
  /** Synchronous, in-memory: does this integrator own the ordinary session? Enables `actAs` and `disposeRequest` for session-authored requests. */
  owns?(sessionId: string): boolean
  /** Synchronous, in-memory: may a stamped caller see this subject? Enables projection and write-target checks. */
  visible?(stamp: Ext, subject: Subject, lookup: Lookup): boolean
  /** Allowed `to` values for stamped callers' messages. */
  recipients?: readonly string[]
  /** Delivery modes (`<channel>:<name>`) this integrator's members accept. */
  modes?: readonly string[]
}
export type SessionModeHandler = (sessionId: string, pointer: Pointer) => void | Promise<void>
export type Exec = { agent?: Agent }
export type HandleResult<T> = T | { error: { code: string; details?: Record<string, unknown> } }
/** Closed operation set for `actAs`; `allowManager` is limited to the handle's own channel. */
export type ActAsOp =
  | { op: 'createSpace'; input: { name: string; purpose?: string } }
  | { op: 'allowManager'; input: { channel: string } }
  | { op: 'invite'; input: { name: string; address: string } }
  | { op: MemberOp; input: any }
  | { op: 'read'; input: { view: 'overview' | 'since'; sinceSeq?: number } }
type MemberOp = 'createItem' | 'reviseItem' | 'ackItem' | 'sendMessage' | 'setStatus' | 'advanceRequest'
export interface IntegrationHandle {
  admit(spaceId: string, cmdId: string, input: { name: string; address: string }): Promise<HandleResult<CommandResult>>
  rebind(spaceId: string, cmdId: string, input: { member: string; address: string }): Promise<HandleResult<CommandResult>>
  retire(spaceId: string, cmdId: string, input: { member: string }): Promise<HandleResult<CommandResult>>
  /** Settle, on the user's behalf, a request authored by this channel's managed member. Never wakes. */
  disposeRequest(spaceId: string, cmdId: string, input: { itemId: string; progress: Progress }): Promise<HandleResult<CommandResult>>
  /** Every commit record of a space that granted this channel; otherwise COLLAB_SPACE_UNAVAILABLE. */
  readManaged(spaceId: string): Promise<HandleResult<CommitRecord[]>>
  /** Run a closed command as an ordinary session this adapter `owns`; refused with COLLAB_CALLER_UNAVAILABLE otherwise. */
  actAs(sessionId: string, spaceId: string, cmdId: string, op: ActAsOp): Promise<HandleResult<any>>
  command(exec: Exec, spaceId: string, cmdId: string, op: { op: MemberOp; input: any }): Promise<HandleResult<CommandResult>>
  read(exec: Exec, spaceId: string, view: 'overview' | 'since', sinceSeq?: number): Promise<HandleResult<unknown>>
  /** Create (or reuse) a space as the ordinary session in `exec` and grant this handle's channel. */
  establish(exec: Exec, spaceId: string, cmdId: string, input: { name: string; purpose: string }): Promise<HandleResult<{ spaceId: string }>>
  registerSessionMode(mode: string, handler: SessionModeHandler): void
  dispose(): void
}
export interface DshCollabService { attach(channel: string, adapter: IntegratorAdapter): IntegrationHandle }

declare module '@deepseek-ai/cordis' {
  interface Context { dshCollab: DshCollabService }
}

/** Member commands a handle may run as the actual execution session; anything else is refused. */
const MEMBER_OPS: Readonly<Record<string, (service: CollabService, ctx: CommandContext, input: any) => Promise<CommandResult>>> = Object.freeze(Object.assign(Object.create(null), {
  createItem: (s: CollabService, c: CommandContext, i: any) => s.createItem(c, i),
  reviseItem: (s: CollabService, c: CommandContext, i: any) => s.reviseItem(c, i),
  ackItem: (s: CollabService, c: CommandContext, i: any) => s.ackItem(c, i),
  sendMessage: (s: CollabService, c: CommandContext, i: any) => s.sendMessage(c, i),
  setStatus: (s: CollabService, c: CommandContext, i: any) => s.setStatus(c, i),
  advanceRequest: (s: CollabService, c: CommandContext, i: any) => s.advanceRequest(c, i),
}))

const ACT_AS_OPS: ReadonlySet<string> = new Set(['createSpace', 'allowManager', 'invite', 'read'])

/** establish outcomes that mean "the caller is not this space's Leader". */
const NOT_LEADER: ReadonlySet<string> = new Set(['COLLAB_FORBIDDEN', 'COLLAB_NOT_MEMBER', 'COLLAB_MEMBER_INACTIVE', 'COLLAB_SPACE_CLOSED'])

/** Whitelisted pointer handed to integrators and mode handlers. */
export function safePointer(pointer: Pointer): Pointer {
  return {
    spaceId: pointer.spaceId, toSeq: pointer.toSeq,
    counts: { message: pointer.counts.message, item: pointer.counts.item, decision: pointer.counts.decision, member: pointer.counts.member },
    from: pointer.from,
    ...(pointer.invited ? { invited: true as const } : {}),
    ...(Number.isSafeInteger(pointer.thread) ? { thread: pointer.thread } : {}),
    ...(typeof pointer.mode === 'string' ? { mode: pointer.mode } : {}),
  }
}

interface Attachment { channel: string; adapter: IntegratorAdapter; epoch: number }
export interface ManagedClaim { channel: string; address: string; epoch: number; parentSessionId?: string; stamped?: StampView }

/**
 * Host-declared integrator channels, their current attachment and attach
 * epoch, and the session-mode registry for ordinary recipients.
 */
export class Integrations {
  private readonly attached = new Map<string, Attachment>()
  private readonly modes = new Map<string, { handler: SessionModeHandler; owner: Attachment }>()
  private epoch = 0
  private closed = false
  readonly providers: RelayProvider[]
  readonly service: DshCollabService
  host?: () => CollabHost | undefined
  access?: SessionAccess
  constructor(readonly channels: readonly string[]) {
    this.providers = channels.map(channel => new RelayProvider(channel, this))
    this.service = Object.freeze({ attach: (channel: string, adapter: IntegratorAdapter) => this.attach(channel, adapter) })
  }
  current(channel: string): Attachment | undefined { return this.attached.get(channel) }
  isCurrent(owner: Attachment) { return this.attached.get(owner.channel) === owner }
  /** Every attached integrator that claims this agent, asked synchronously; throwing counts as no claim. */
  claims(agent: Agent): ManagedClaim[] {
    const out: ManagedClaim[] = []
    for (const owner of this.attached.values()) {
      let resolved: unknown
      try { resolved = owner.adapter.resolveCaller(agent) } catch { resolved = undefined }
      const claim = this.claimOf(owner, resolved)
      if (claim) out.push(claim)
    }
    return out
  }
  /** Keep address-only claims visible for ambiguity checks. Only a verified parent binding can authorize a child. */
  private claimOf(owner: Attachment, resolved: unknown): ManagedClaim | undefined {
    if (typeof resolved === 'string') return resolved.length > 0 ? { channel: owner.channel, address: resolved, epoch: owner.epoch } : undefined
    if (!resolved || typeof resolved !== 'object' || Array.isArray(resolved)) return
    const { address, parentSessionId, stamp } = resolved as { address?: unknown; parentSessionId?: unknown; stamp?: unknown }
    if (typeof address !== 'string' || !address.length) return
    const claim: ManagedClaim = { channel: owner.channel, address, epoch: owner.epoch }
    if (typeof parentSessionId === 'string') claim.parentSessionId = parentSessionId
    if (stamp === undefined) return claim
    const key = stampKey(stamp)
    if (key === undefined) return
    const value = JSON.parse(key) as Ext
    const adapter = owner.adapter
    const visible = typeof adapter.visible === 'function' ? (subject: Subject, lookup: Lookup) => adapter.visible!(structuredClone(value), structuredClone(subject), lookup) === true : undefined
    const recipients = Array.isArray(adapter.recipients) ? adapter.recipients.filter((r): r is string => typeof r === 'string') : []
    return { ...claim, stamped: { stamp: value, key, recipients, ...(visible ? { visible } : {}) } }
  }
  supportsSessionMode(mode: string) { return this.modes.has(mode) }
  sessionMode(mode: string) { return this.modes.get(mode)?.handler }
  /** Invalidate every handle first; later attach calls are refused. */
  close() {
    this.closed = true
    for (const owner of [...this.attached.values()]) this.detach(owner)
  }
  private detach(owner: Attachment) {
    if (!this.isCurrent(owner)) return
    this.attached.delete(owner.channel)
    for (const [mode, entry] of this.modes) if (entry.owner === owner) this.modes.delete(mode)
  }
  private attach(channel: string, adapter: IntegratorAdapter): IntegrationHandle {
    if (this.closed) throw new CollabError('COLLAB_SERVICE_CLOSING')
    if (typeof channel !== 'string' || !this.channels.includes(channel)) throw new CollabError('COLLAB_BAD_CHANNEL')
    if (this.attached.has(channel)) throw new CollabError('COLLAB_CHANNEL_ATTACHED')
    if (!adapter || typeof adapter.resolveCaller !== 'function' || typeof adapter.holds !== 'function' || typeof adapter.claim !== 'function' || typeof adapter.presence !== 'function' || typeof adapter.deliver !== 'function') throw new CollabError('COLLAB_BAD_ARGUMENTS')
    const owner: Attachment = { channel, adapter, epoch: ++this.epoch }
    this.attached.set(channel, owner)
    return this.handle(owner)
  }
  private handle(owner: Attachment): IntegrationHandle {
    const relay = this.providers.find(p => p.channel === owner.channel)!
    const detached = { error: { code: 'COLLAB_CHANNEL_DETACHED' } }
    const ready = () => {
      const host = this.host?.()
      if (!host) throw new CollabError('COLLAB_SERVICE_NOT_READY')
      return host
    }
    /** Manager command: the guard checks the attach epoch and, for admit/rebind, that the new address is still held. */
    const managed = async (spaceId: string, cmdId: string, address: string | undefined, run: (service: CollabService, ctx: CommandContext) => Promise<CommandResult>): Promise<HandleResult<CommandResult>> => {
      if (!this.isCurrent(owner)) return detached
      let reason: 'detached' | 'unclaimed' | undefined
      const guard = () => {
        if (!this.isCurrent(owner)) { reason = 'detached'; return false }
        if (address !== undefined) {
          let held = false
          try { held = owner.adapter.holds(address) === true } catch { held = false }
          if (!held) { reason = 'unclaimed'; return false }
        }
        return true
      }
      try {
        const host = ready()
        const ctx: CommandContext = { principal: principals.manager(relay.id), spaceId, cmdId, guard }
        return await host.command(ctx, spaceId, cmdId, service => run(service, ctx))
      } catch (error) {
        if (!this.isCurrent(owner)) return detached
        if (error instanceof CollabError && error.code === 'COLLAB_CALLER_STALE') return { error: { code: reason === 'unclaimed' ? 'COLLAB_ADDRESS_UNCLAIMED' : 'COLLAB_CHANNEL_DETACHED' } }
        return { error: safeError(error) }
      }
    }
    /** Member call as the actual execution session; the handle must stay attached until the kernel boundary. */
    const asCaller = async <T>(exec: Exec, run: (host: CollabHost, caller: Caller) => Promise<T>): Promise<HandleResult<T>> => {
      if (!this.isCurrent(owner)) return detached
      try {
        const caller = this.access!.caller(exec ?? {})
        const scoped: Caller = { ...caller, guard: () => this.isCurrent(owner) && caller.guard() }
        return await run(ready(), scoped)
      } catch (error) {
        if (!this.isCurrent(owner)) return detached
        return { error: safeError(error) }
      }
    }
    /** Call as an owned ordinary session; owns is re-read at the kernel boundary through the guard. */
    const asOwned = async <T>(sessionId: string, run: (host: CollabHost, caller: Caller) => Promise<T>): Promise<HandleResult<T>> => {
      if (!this.isCurrent(owner)) return detached
      try {
        const owns = owner.adapter.owns
        if (typeof owns !== 'function') throw new CollabError('COLLAB_CALLER_UNAVAILABLE')
        const caller = await this.access!.owned(sessionId, id => owns.call(owner.adapter, id))
        const scoped: Caller = { ...caller, guard: () => this.isCurrent(owner) && caller.guard() }
        return await run(ready(), scoped)
      } catch (error) {
        if (!this.isCurrent(owner)) return detached
        if (error instanceof CollabError && error.code === 'COLLAB_CALLER_STALE') return { error: { code: 'COLLAB_CALLER_UNAVAILABLE' } }
        return { error: safeError(error) }
      }
    }
    const handle: IntegrationHandle = {
      admit: (spaceId, cmdId, input) => managed(spaceId, cmdId, input?.address, (s, c) => s.admitMember(c, { name: input.name, address: input.address })),
      rebind: (spaceId, cmdId, input) => managed(spaceId, cmdId, input?.address, (s, c) => s.rebindMember(c, { member: input.member, address: input.address })),
      retire: (spaceId, cmdId, input) => managed(spaceId, cmdId, undefined, (s, c) => s.retireMember(c, { member: input.member })),
      actAs: async (sessionId, spaceId, cmdId, op) => {
        if (!this.isCurrent(owner)) return detached
        const name = op && typeof op === 'object' ? op.op : undefined
        const input = op?.input
        const bad = { error: { code: 'COLLAB_BAD_ARGUMENTS' } }
        if (typeof name !== 'string' || typeof cmdId !== 'string' || !input || typeof input !== 'object' || Array.isArray(input)) return bad
        const member = MEMBER_OPS[name]
        if (!member && !ACT_AS_OPS.has(name)) return bad
        if (name === 'allowManager' && input.channel !== owner.channel) return bad
        if (name === 'read' && input.view !== 'overview' && input.view !== 'since') return bad
        if (name === 'sendMessage' && input.mode !== undefined && (typeof input.mode !== 'string' || !input.mode.startsWith(`${owner.channel}:`))) return { error: { code: 'COLLAB_BAD_MODE' } }
        return asOwned(sessionId, async (host, caller) => {
          if (name === 'read') {
            const ctx = host.context(caller, spaceId)
            const value = await host.read<unknown>(ctx, spaceId, service => input.view === 'overview' ? service.overview(ctx) : service.readSince(ctx, input.sinceSeq ?? 0))
            if (!caller.guard()) throw new CollabError('COLLAB_CALLER_UNAVAILABLE')
            return JSON.parse(JSON.stringify(value))
          }
          const ctx = host.context(caller, spaceId, cmdId)
          const result = await host.command(caller, spaceId, cmdId, service => {
            if (member) return member(service, ctx, input)
            if (name === 'createSpace') return service.createSpace(ctx, { name: input.name, address: sessionId, kind: 'agent', ...(input.purpose === undefined ? {} : { purpose: input.purpose }) })
            if (name === 'allowManager') return service.allowManager(ctx, { channel: owner.channel })
            return service.invite(ctx, { name: input.name, address: input.address, kind: 'agent' })
          })
          const plain = JSON.parse(JSON.stringify(result))
          return name === 'invite' && this.access!.policy.memberTrust === true ? { ...plain, autoJoined: await autoJoin(host, this.access!, spaceId, input.address) } : plain
        })
      },
      command: async (exec, spaceId, cmdId, op) => {
        if (!this.isCurrent(owner)) return detached
        const name = op && typeof op === 'object' ? op.op : undefined
        const run = typeof name === 'string' ? MEMBER_OPS[name] : undefined
        const input = op?.input
        if (!run || !input || typeof input !== 'object' || Array.isArray(input)) return { error: { code: 'COLLAB_BAD_ARGUMENTS' } }
        // A handle may only use its own channel's delivery modes.
        if (name === 'sendMessage' && input.mode !== undefined && (typeof input.mode !== 'string' || !input.mode.startsWith(`${owner.channel}:`))) return { error: { code: 'COLLAB_BAD_MODE' } }
        return asCaller(exec, async (host, caller) => {
          const prepared = await prepareWrite(host, caller, spaceId, cmdId, name as MemberOp, input)
          if ('error' in prepared) throw new CollabError(prepared.error)
          const ctx = host.context(prepared.caller, spaceId, prepared.cmdId)
          return host.command(ctx, spaceId, prepared.cmdId, service => run(service, ctx, prepared.input))
        })
      },
      read: async (exec, spaceId, view, sinceSeq = 0) => {
        if (!this.isCurrent(owner)) return detached
        if (view !== 'overview' && view !== 'since') return { error: { code: 'COLLAB_BAD_ARGUMENTS' } }
        return asCaller(exec, async (host, caller) => {
          const ctx = host.context(caller, spaceId)
          const value = await host.read<unknown>(ctx, spaceId, service => stampedRead(host, service, ctx, caller, view, sinceSeq) ?? (view === 'overview' ? service.overview(ctx) : service.readSince(ctx, sinceSeq)))
          if (!caller.guard()) throw new CollabError('COLLAB_CALLER_UNAVAILABLE')
          return JSON.parse(JSON.stringify(value))
        })
      },
      disposeRequest: (spaceId, cmdId, input) => managed(spaceId, cmdId, undefined, (s, c) => {
        const owns = owner.adapter.owns
        const authorOwned = typeof owns === 'function' ? (address: string) => owns.call(owner.adapter, address) === true : undefined
        return s.disposeManagedRequest(authorOwned ? { ...c, authorOwned } : c, { itemId: input?.itemId, progress: input?.progress })
      }),
      readManaged: async spaceId => {
        if (!this.isCurrent(owner)) return detached
        const unavailable = { error: { code: 'COLLAB_SPACE_UNAVAILABLE' } }
        let records: CommitRecord[]
        try {
          const host = ready()
          records = await host.read(undefined, spaceId, service => service.readSince({ spaceId, principal: principals.internal('host-index') }, 0))
        } catch (error) {
          if (!this.isCurrent(owner)) return detached
          if (error instanceof CollabError && (error.code === 'COLLAB_SERVICE_NOT_READY' || error.code === 'COLLAB_SERVICE_CLOSING')) return { error: safeError(error) }
          return unavailable
        }
        let state: SpaceState | undefined
        try { for (const record of records) state = reduce(state, record) } catch { state = undefined }
        // Only spaces whose Leader granted this channel; anything else looks like an absent space.
        if (!state || !state.managers.includes(owner.channel)) return this.isCurrent(owner) ? unavailable : detached
        if (!this.isCurrent(owner)) return detached
        return structuredClone(records)
      },
      establish: async (exec, spaceId, cmdId, input) => {
        if (!this.isCurrent(owner)) return detached
        if (typeof cmdId !== 'string' || !cmdId || !input || typeof input !== 'object') return { error: { code: 'COLLAB_BAD_ARGUMENTS' } }
        return asCaller(exec, async (host, caller) => {
          // Only a real ordinary session may create a space and grant a channel; never the integrator itself.
          if (caller.channel !== 'dsh-session') throw new CollabError('COLLAB_CALLER_UNAVAILABLE')
          try {
            const ctx = host.context(caller, spaceId, `${cmdId}:create`)
            await host.command(ctx, spaceId, ctx.cmdId, service => service.createSpace(ctx, { name: input.name, address: caller.address, kind: 'agent', purpose: input.purpose }))
          } catch (error) { if (!(error instanceof CollabError && error.code === 'COLLAB_SPACE_EXISTS')) throw error }
          try {
            const ctx = host.context(caller, spaceId, `${cmdId}:allow`)
            await host.command(ctx, spaceId, ctx.cmdId, service => service.allowManager(ctx, { channel: owner.channel }))
          } catch (error) {
            if (!(error instanceof CollabError)) throw error
            // Our own declared channel is valid, so BAD_CHANNEL here can only mean "already granted".
            if (error.code === 'COLLAB_BAD_CHANNEL') return { spaceId }
            // Not the Leader, not a member, closed: indistinguishable from an absent space.
            if (NOT_LEADER.has(error.code)) throw new CollabError('COLLAB_SPACE_UNAVAILABLE')
            throw error
          }
          return { spaceId }
        })
      },
      registerSessionMode: (mode, handler) => {
        if (!this.isCurrent(owner)) throw new CollabError('COLLAB_CHANNEL_DETACHED')
        if (typeof mode !== 'string' || !MODE.test(mode) || !mode.startsWith(`${owner.channel}:`) || typeof handler !== 'function') throw new CollabError('COLLAB_BAD_MODE')
        if (this.modes.has(mode)) throw new CollabError('COLLAB_MODE_TAKEN')
        this.modes.set(mode, { handler, owner })
      },
      dispose: () => this.detach(owner),
    }
    return Object.freeze(handle)
  }
}

/**
 * One relay provider per declared channel, registered at startup because the
 * kernel's provider list is fixed. Behavior follows the current attachment.
 */
export class RelayProvider implements ChannelProvider {
  readonly id: string
  readonly managed = true
  constructor(readonly channel: string, private readonly integrations: Integrations) { this.id = `dsh-collab:${channel}` }
  async claim(address: string, kind: MemberKind): Promise<Binding | null> {
    const owner = this.integrations.current(this.channel)
    if (!owner || kind !== 'agent' || typeof address !== 'string') return null
    let claimed = false
    try { claimed = (await owner.adapter.claim(address)) === true } catch { claimed = false }
    if (!claimed || !this.integrations.isCurrent(owner)) return null
    return { channel: this.channel, address, supports: { wake: true, confirm: false } }
  }
  async presence(member: Member): Promise<Presence> {
    const owner = this.integrations.current(this.channel)
    if (!owner) return 'unreachable'
    try {
      const value = await owner.adapter.presence({ name: member.name, address: member.binding.address })
      return PRESENCE.includes(value) ? value : 'unknown'
    } catch { return 'unknown' }
  }
  async deliver(member: Member, pointer: Pointer): Promise<void> {
    const owner = this.integrations.current(this.channel)
    if (!owner || member.binding.channel !== this.channel) throw new CollabError('COLLAB_CHANNEL_DETACHED')
    await owner.adapter.deliver({ name: member.name, address: member.binding.address }, safePointer(pointer))
  }
  supportsMode(mode: string): boolean {
    const owner = this.integrations.current(this.channel)
    return !!owner && typeof mode === 'string' && mode.startsWith(`${this.channel}:`) && Array.isArray(owner.adapter.modes) && owner.adapter.modes.includes(mode)
  }
}
