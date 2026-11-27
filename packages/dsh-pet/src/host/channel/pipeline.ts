/**
 * The inbound pipeline: one Lark event to one legacy Invocation, or one unified locus Delivery.
 *
 * This is the join between the pure decisions (parse, admit, route, render)
 * and Pet's durable model. It stays deliberately linear — every stage may
 * refuse, and a refusal always ends the event quietly rather than partially
 * applying it.
 */

import { randomUUID } from 'node:crypto'
import { captureChatContext, renderChannelPrompt } from './context.js'
import {
  entranceReadProbeFor,
  measureEntranceReadability,
  type EntranceReadability,
} from './entrance-capability.js'
import {
  admitInboundEvent,
  MessageDedup,
  parseInboundLine,
  type AdmissionRefusal,
  type LarkInboundEvent,
} from './event.js'
import { markInProgress } from './feedback.js'
import { parseCommand } from '../qa/command.js'
import { isQaChatLive } from '../qa/occupancy.js'
import type { LarkClient, LarkPermissionDiagnostic } from './lark.js'
import { routeChat, type WorkspaceLocator } from './route.js'
import type { PetCoordinator } from '../coordinator.js'
import type { PetRepository } from '../repository.js'
import type { PetChatBinding } from '../spec.js'
import type { LocusChannelControllerPort } from './locus-capability.js'
import { extractLocusEndpoint, parseLocusControlCommand, type LocusAuthorizationResolver } from '../locus/admission.js'
import type { LocusChannelEvent, LocusControllerResult } from './locus-controller.js'
import { scopeKeyOf } from '../../wire.js'

/** What happened to one inbound line. */
export type IntakeOutcome =
  | {
      readonly kind: 'ignored'
      readonly reason: AdmissionRefusal | 'unparsable' | 'disabled' | 'bot-identity-unresolved' | string
      readonly diagnostic?: LarkPermissionDiagnostic
    }
  | { readonly kind: 'unroutable'; readonly reason: string }
  | { readonly kind: 'accepted'; readonly invocationId: string; readonly taskId?: string }
  | {
      /** A unified locus Delivery; deliberately not represented as an Invocation. */
      readonly kind: 'locus-accepted'
      readonly deliveryId: string
      readonly executionId: string
      readonly locusId: string
    }
  | {
      readonly kind: 'locus-duplicate'
      readonly deliveryId: string
      readonly locusId: string
    }
  | {
      /** A control command handled without creating a Delivery. */
      readonly kind: 'control'
      readonly command: Extract<LocusControllerResult, { kind: 'control' }>['command']
      readonly ok: boolean
      readonly reason?: string
      readonly text?: string
    }
  | { readonly kind: 'answered'; readonly taskId: string }
  | { readonly kind: 'error'; readonly reason: string }

/** Delivers a QA group's messages into its fork child. */
export interface QaDeliveryPort {
  /**
   * @param event - The admitted event.
   * @param text - Admitted message text.
   * @param binding - The qa binding this chat routed to.
   * @returns what happened, in the pipeline's vocabulary.
   */
  deliver(
    event: LarkInboundEvent,
    text: string,
    binding: PetChatBinding,
  ): Promise<IntakeOutcome>
}

/** Everything the pipeline needs from its Host. */
export interface PipelineDeps {
  readonly repository: PetRepository
  readonly coordinator: PetCoordinator
  readonly client: LarkClient
  readonly locator: WorkspaceLocator
  /** Replay watermark: messages older than this are redeliveries. */
  readonly watermark: () => number
  /**
   * QA delivery, when this Host composed it.
   *
   * Absent on a Host without the subagent seam. A qa binding then refuses
   * rather than falling through to workspace dispatch: that would run a
   * group's question in a fresh executor with none of the inherited context
   * the group exists for.
   */
  readonly qaDelivery?: QaDeliveryPort
  /**
   * Handles `/bind` in groups that have no QA binding yet.
   *
   * Absent on a Host without QA support, in which case the command is never
   * recognised and such groups behave exactly as before.
   */
  readonly bindCommand?: BindCommandPort
  /**
   * Optional unified locus channel. When supplied it is the exclusive Feishu
   * business path: legacy route/chat_bindings/Invocation/QA delivery are not
   * consulted. The controller itself fails closed when its turn observer is
   * absent.
   */
  readonly locusController?: Pick<LocusChannelControllerPort, 'handle'>
  /**
   * Breaking-cutover fence used by production. When true, an absent unified
   * controller is an unavailable channel, never permission to enter the
   * retained legacy test/migration pipeline below.
   */
  readonly requireLocus?: boolean
  /** Durable authorization lookup for the exact unified endpoint. */
  readonly locusAuthorization?: LocusAuthorizationResolver
  readonly locusAccessMode?: (endpoint: import('../locus/admission.js').LocusEndpoint) => import('../locus/contract-v20.js').LocusAccessModeV20 | undefined
  /** Reports an outcome for diagnostics. */
  readonly onOutcome?: (outcome: IntakeOutcome, event?: LarkInboundEvent) => void
}

/** Runs one `/bind` and reports back in the pipeline's vocabulary. */
export interface BindCommandPort {
  /**
   * @param event - The admitted event carrying the command.
   * @param prefix - The session prefix as typed; empty when none was given.
   * @returns what happened, for diagnostics.
   */
  handle(event: LarkInboundEvent, prefix: string): Promise<IntakeOutcome>
  /**
   * Release a group that `/bind` attached.
   * @param event - The admitted event carrying the command.
   * @returns what happened, for diagnostics.
   */
  unbind(event: LarkInboundEvent): Promise<IntakeOutcome>
}

/**
 * The reply for an entry that stopped serving because its owner stopped it
 * (`retired-endpoint` is the admission reason for a `stopped` row, D7).
 *
 * A stopped GROUP BODY has three ways out, all for the owner (allowlist): `-w
 * <workspace> <request>` starts it again in that workspace (a new work session,
 * or the old one when it is that workspace's own), `/bind` of the old session
 * restores it, `/bind` of another work session rebinds it. A TOPIC can only
 * restore with `/bind` of the same session: the work session belongs to the
 * whole chat, so the rest happens in the group chat.
 *
 * `workspaceSelection` says the message carried `-w`, which must not be dropped
 * without a word. A well-formed `-w` on a group body never reaches this reply
 * (admission lets it through), so on a group body it means a MALFORMED `-w`
 * (`malformed`); in a topic any `-w` does not apply.
 */
export function renderLocusUnavailableReply(options: {
  readonly topic?: boolean
  readonly workspaceSelection?: 'malformed' | 'valid'
} = {}): string {
  if (options.topic === true) {
    const lead = options.workspaceSelection === undefined
      ? '这个入口已停止服务。'
      : '这个入口已停止服务，本次 -w 没有生效（话题内不能用 -w 换工作区，也不能换绑）。'
    const elsewhere = options.workspaceSelection === undefined
      ? '要换工作区请在群聊（话题之外）操作'
      : '要换工作区请在群聊（话题之外）操作：群入口已停止时直接发 -w，仍在服务时先 /unbind'
    return `${lead}如需继续，请在本话题 @ 机器人发送 /bind 加原来那个会话的 id 前缀（至少 6 位）重新启用；话题内不能换绑到其它会话，${elsewhere}；重新启用后的入口从只读开始。`
  }
  const lead = options.workspaceSelection === undefined
    ? '这个入口已停止服务。'
    : '这个入口已停止服务，本次 -w 没有生效（用法：-w <工作区名> <工作要求>，两者都不能缺；标题含空白的工作区请用 /bind）。'
  return `${lead}如需继续，请在本入口 @ 机器人：发送 -w <工作区名> <工作要求>，在该工作区新建工作会话并重新启用（就是原会话所在的工作区时恢复原会话）；或发送 /bind 加会话 id 前缀（至少 6 位）：绑回原来那个会话即恢复，绑到其它工作会话即换绑；重新启用或换绑后的入口都从只读开始。`
}

/** Whether this message tried `-w` (even malformed), and whether it came from a topic. */
function stoppedReplyContext(event: LarkInboundEvent): {
  readonly topic: boolean
  readonly workspaceSelection?: 'malformed' | 'valid'
} {
  const extracted = extractLocusEndpoint(event)
  const names = (event.mentions ?? []).map(mention => mention.name).filter((name): name is string => typeof name === 'string')
  const command = parseLocusControlCommand(typeof event.content === 'string' ? event.content : '', names)
  return {
    topic: extracted.ok && extracted.endpoint.threadId !== undefined,
    ...(command.kind === 'workspace-invalid'
      ? { workspaceSelection: 'malformed' as const }
      : command.kind === 'workspace'
        ? { workspaceSelection: 'valid' as const }
        : {}),
  }
}

/**
 * The reply for an entry whose SOURCE (work) session the owner archived.
 *
 * Unlike a stopped entry, nothing was wrong with the entry itself: the session
 * it serves was taken out of the owner's view. Restoring it brings the entry
 * back by itself; `/bind` moves the entry to a session that is in use. Neither
 * is done for them: an ordinary @ never re-points an entry at a new source.
 */
export function renderSourceArchivedReply(): string {
  return '来源会话已归档，这个入口暂停服务。'
    + '恢复该会话后本入口会自动恢复；或在本入口 @ 机器人发送 /bind 加要改用的会话 id 前缀（至少 6 位），'
    + '把本入口绑定到新的工作主会话。新入口从只读（read）权限开始。'
}

/** How many times one entry is told its source is archived before it is left alone. */
export const SOURCE_ARCHIVED_RECEIPT_LIMIT = 3

/**
 * Consumes inbound lines and turns the admissible ones into work.
 *
 * Holds the dedup window, which is why it is an object rather than a function:
 * the window must survive across events.
 */
export class InboundPipeline {
  private readonly dedup = new MessageDedup()
  /** Receipts already sent per entry about an archived source (in-process, bounded). */
  private readonly sourceArchivedReceipts = new Map<string, number>()

  /**
   * Whether this event's entry is refused because its source session is
   * archived, and whether it may still be told so.
   * @returns `none` (not that case), `reply` (tell them) or `silent` (limit reached).
   */
  private sourceArchivedReceipt(event: LarkInboundEvent): 'none' | 'reply' | 'silent' {
    const authorization = this.deps.locusAuthorization
    const extracted = extractLocusEndpoint(event)
    if (authorization === undefined || !extracted.ok) return 'none'
    let resolved: ReturnType<LocusAuthorizationResolver>
    try {
      resolved = authorization(extracted.endpoint)
    } catch {
      return 'none'
    }
    if (typeof resolved === 'string' || resolved.state !== 'retired' || resolved.reason !== 'source-archived') {
      return 'none'
    }
    const key = extracted.endpoint.key
    const sent = this.sourceArchivedReceipts.get(key) ?? 0
    if (sent >= SOURCE_ARCHIVED_RECEIPT_LIMIT) return 'silent'
    this.sourceArchivedReceipts.set(key, sent + 1)
    return 'reply'
  }

  /**
   * @param deps - Host collaborators.
   */
  constructor(private readonly deps: PipelineDeps) {}

  /**
   * Process one NDJSON line from the consumer.
   * @param line - The raw line.
   * @returns what happened, for diagnostics.
   */
  async handleLine(line: string): Promise<IntakeOutcome> {
    const event = parseInboundLine(line)
    if (event === undefined) return this.report({ kind: 'ignored', reason: 'unparsable' })
    return this.handleEvent(event)
  }

  /**
   * Process one parsed event.
   * @param event - The inbound event.
   * @returns what happened, for diagnostics.
   */
  async handleEvent(event: LarkInboundEvent): Promise<IntakeOutcome> {
    const { repository } = this.deps
    const config = repository.getChannelConfig()
    if (!config.enabled) return this.report({ kind: 'ignored', reason: 'disabled' }, event)

    // Unified locus is an opt-in replacement, not a side route. Once composed,
    // every Feishu business event goes through the exact endpoint/locus/child
    // controller; no legacy binding, Invocation, or QA delivery lookup may
    // inspect the event. Bootstrap/subscription lifecycle remains owned by the
    // surrounding ChannelService.
    if (this.deps.locusController !== undefined) {
      // Bot auth/profile can expire after onboarding. Re-probe for every
      // unified Delivery before accepting durable work; otherwise the child
      // would be told it can read/reply while the platform identity is gone.
      if (!await this.deps.client.botReady().catch(() => false)) {
        return this.report({ kind: 'unroutable', reason: 'The Pet bot identity is unavailable.' }, event)
      }
      const authorization = this.deps.locusAuthorization
      if (authorization === undefined) {
        return this.report({ kind: 'unroutable', reason: 'Unified locus authorization is unavailable.' }, event)
      }
      try {
        const outcome = mapLocusOutcome(await this.deps.locusController.handle(event, {
          ...(config.botOpenId === undefined ? {} : { botOpenId: config.botOpenId }),
          allowOpenIds: config.allowOpenIds,
          watermark: this.deps.watermark(),
          isDuplicate: messageId => this.dedup.check(messageId),
          authorization,
          ...(this.deps.locusAccessMode === undefined && authorization.accessMode === undefined
             ? {}
             : { accessMode: this.deps.locusAccessMode ?? authorization.accessMode }),
        }))
        if (
          outcome.kind === 'ignored'
          && outcome.reason === 'retired-endpoint'
          && typeof event.message_id === 'string'
          && event.message_id !== ''
          && typeof event.sender_id === 'string'
          && config.allowOpenIds.includes(event.sender_id)
        ) {
          // Breaking cutover is visible rather than silently taking the old
          // endpoint under the default main. This is a bounded Host diagnostic,
          // not a business answer; failure stays fail-soft.
          const archived = outcome.reason === 'retired-endpoint' ? this.sourceArchivedReceipt(event) : 'none'
          if (archived !== 'silent') {
            await this.deps.client.reply(
              event.message_id,
              archived === 'reply'
                ? renderSourceArchivedReply()
                : renderLocusUnavailableReply(stoppedReplyContext(event)),
            ).catch(() => undefined)
          }
        }
        return this.report(outcome, event)
      } catch (error) {
        return this.report(
          {
            kind: 'unroutable',
            reason: `Unified locus channel failed closed: ${error instanceof Error ? error.message : String(error)}`,
          },
          event,
        )
      }
    }

    if (this.deps.requireLocus === true) {
      return this.report(
        { kind: 'unroutable', reason: 'Unified locus capability is unavailable; legacy Feishu execution is retired.' },
        event,
      )
    }

    if (config.botOpenId === undefined) {
      return this.report({ kind: 'ignored', reason: 'bot-identity-unresolved' }, event)
    }

    const decision = admitInboundEvent(event, {
      allowOpenIds: config.allowOpenIds,
      ...(config.botOpenId !== undefined ? { botOpenId: config.botOpenId } : {}),
      watermark: this.deps.watermark(),
      isDuplicate: messageId => this.dedup.check(messageId),
      // Any qa binding exempts the allowlist, INCLUDING an invalidated one:
      // the invalidated group owes its members a bounded notice (handled by
      // the qa delivery layer), and blocking them here would silence it.
      // LIVE, not merely present: a released or invalidated binding keeps its
      // row (it points at a child whose history stays readable), and treating
      // that as a qa chat would keep exempting strangers from the allowlist
      // in a group nobody is serving any more.
      isQaChat: chatId => isQaChatLive(repository, chatId),
    })
    if (!decision.admit) return this.report({ kind: 'ignored', reason: decision.reason }, event)

    // Idempotency at the durable layer as well as the in-memory window: a
    // redelivery after a restart finds the window empty but the row present.
    const known = repository.findChannelByTriggerMessage(event.message_id)
    if (known !== undefined) return this.report({ kind: 'ignored', reason: 'duplicate' }, event)

    // Command recognition sits AFTER the whole gauntlet and BEFORE routing.
    // After, because a command is not a bypass — mention, dedup, watermark and
    // message type all still decide first. Before, because an unbound group's
    // messages would otherwise be discarded or routed to a workspace, and
    // `/bind` would never reach anything.
    //
    // Only in groups with no QA binding: once bound, the same text is
    // conversation again, and re-parsing it would hijack ordinary questions.
    const bindTarget = this.deps.bindCommand
    if (bindTarget !== undefined) {
      const parsed = parseCommand(decision.text)
      // Recognised on BOTH sides, then refused with a reason. Gating
      // recognition on the group's state instead made `/bind` in an already
      // bound group fall through as an ordinary question: the user got
      // whatever the child chose to say and never the one fact they needed
      // ("this group is already bound"), while the `chat-occupied` branch
      // became unreachable — a refusal nobody could ever see.
      //
      // An explicit verb aimed at the bot is a command attempt in any group.
      // Answering "you cannot do that here" is both more useful and more
      // honest than silently treating it as conversation.
      if (parsed.kind !== 'none') {
        // The exemption that lets any member ask questions does NOT extend to
        // binding or unbinding: an existing group's members were never vetted
        // by the owner for that. A non-allowlist sender is dropped in silence,
        // like every other refusal — answering "you may not" would confirm to
        // an unauthorised person that an agent stands behind this bot.
        const config = repository.getChannelConfig()
        const sender = event.sender_id ?? ''
        if (!config.allowOpenIds.includes(sender)) {
          return this.report({ kind: 'ignored', reason: 'not-allowed-sender' }, event)
        }
        return this.report(
          parsed.kind === 'unbind'
            ? await bindTarget.unbind(event)
            : await bindTarget.handle(event, parsed.kind === 'bind' ? parsed.prefix : ''),
          event,
        )
      }
    }

    const route = await routeChat(
      repository,
      this.deps.locator,
      { chatId: event.chat_id, chatType: event.chat_type },
      this.deps.client,
    )
    if (route.routed === false) {
      return this.report({ kind: 'unroutable', reason: route.reason }, event)
    }
    if (route.routed === 'qa') {
      // QA groups have their own delivery path (a fork child fed through the
      // host queue). Without that service wired, refusing is the fail-closed
      // answer — a qa binding must never fall back to workspace dispatch.
      const qa = this.deps.qaDelivery
      if (qa === undefined) {
        return this.report(
          { kind: 'unroutable', reason: 'QA delivery is not available in this Host' },
          event,
        )
      }
      return this.report(await qa.deliver(event, decision.text, route.binding), event)
    }

    try {
      return await this.admitToWork(event, decision.text, route)
    } catch (error) {
      return this.report(
        { kind: 'error', reason: error instanceof Error ? error.message : String(error) },
        event,
      )
    }
  }

  /** Create or continue work for an admitted message. */
  private async admitToWork(
    event: LarkInboundEvent,
    text: string,
    route: {
      readonly workspaceId: string
      readonly workspacePath: string
      readonly binding: { readonly chatName?: string | undefined }
    },
  ): Promise<IntakeOutcome> {
    const { repository, coordinator } = this.deps
    const scopeKey = scopeKeyOf('chat', event.chat_id)

    // A message arriving while the Agent is waiting for input IS the answer.
    // Queueing it instead would leave the Agent waiting for something the user
    // believes they already sent.
    const active = repository.findActiveTaskByScope(scopeKey)
    if (active !== undefined) {
      const current = repository.findCurrentInvocation(active.id)
      if (current?.status === 'waiting-user') {
        await coordinator.answer(active.id, text)
        return this.report({ kind: 'answered', taskId: active.id }, event)
      }
    }

    const invocationId = `inv-${randomUUID()}`
    // Record the reply target BEFORE the work starts: the binding is the only
    // authority for where an answer may go, and work that outran it could
    // settle with nowhere to report.
    await repository.putInvocationChannel({
      invocationId,
      chatId: event.chat_id,
      chatType: event.chat_type,
      triggerMessageId: event.message_id,
      ...(event.root_id !== undefined ? { rootMessageId: event.root_id } : {}),
      senderOpenId: event.sender_id ?? '',
      createdAt: Date.now(),
    })

    const context = await captureChatContext(this.deps.client, event.chat_id, event.message_id)
    // The asker's display name comes from the trigger's own history record:
    // the history API resolves sender names while the inbound event carries
    // only an open_id. No extra call, and no contact scope for Pet to hold.
    const resolvedSender = context.trigger?.senderName
    const senderName =
      resolvedSender !== undefined && resolvedSender !== 'unknown' ? resolvedSender : undefined
    // Remember it so Settings can show a person instead of an `ou_…`. A
    // cache only: admission never consults it.
    const sender = event.sender_id ?? ''
    if (senderName !== undefined && sender !== '') {
      const current = repository.getChannelConfig()
      if (current.knownNames?.[sender] !== senderName) {
        await repository.updateChannelConfig(latest => ({
          ...latest,
          knownNames: { ...(latest.knownNames ?? {}), [sender]: senderName },
          updatedAt: Date.now(),
        }))
      }
    }
    // Probed per Invocation rather than cached: a bot login can expire between
    // one message and the next, and a stale "you can read Lark" briefing is
    // worse than none.
    const larkReady = await this.deps.client.botReady()
    // Measured, not inferred from `larkReady`: bot identity proves the
    // transport, not that reading THIS entrance succeeds. Bounded so a slow
    // CLI cannot hold up the admission; a timeout renders as "unconfirmed".
    const entranceRead: EntranceReadability = larkReady
      ? await measureEntranceReadability(
        // The channel admission path has no cancellation source of its own:
        // the deadline is what bounds it.
        { chatId: event.chat_id },
        { probe: entranceReadProbeFor(this.deps.client) },
      )
      : 'unconfirmed'
    const prompt = renderChannelPrompt(
      {
        chatType: event.chat_type,
        chatId: event.chat_id,
        messageId: event.message_id,
        larkReady,
        entranceRead,
        ...(route.binding.chatName !== undefined ? { chatName: route.binding.chatName } : {}),
        senderOpenId: event.sender_id ?? '',
        ...(senderName !== undefined ? { senderName } : {}),
        text,
      },
      context,
    )

    // Mark it in progress BEFORE dispatching. `acceptConversation` awaits all
    // the way through dispatch, and a fast turn settles inside that call — so
    // reacting afterwards means the working mark appears after the work is
    // already done, or never, leaving only a bare DONE on the message.
    await markInProgress(repository, this.deps.client, invocationId)

    const accepted = await this.deps.coordinator.acceptConversation({
      invocationId,
      scopeKey,
      chatId: event.chat_id,
      ...(route.binding.chatName !== undefined ? { chatName: route.binding.chatName } : {}),
      workspaceId: route.workspaceId,
      workspacePath: route.workspacePath,
      prompt,
    })

    return this.report(
      { kind: 'accepted', invocationId: accepted.invocation.id, taskId: accepted.task.id },
      event,
    )
  }

  /** Publish an outcome and return it. */
  private report(outcome: IntakeOutcome, event?: LarkInboundEvent): IntakeOutcome {
    this.deps.onOutcome?.(outcome, event)
    return outcome
  }
}

/** Keep the public channel intake vocabulary free of Invocation semantics. */
function mapLocusOutcome(result: LocusControllerResult): IntakeOutcome {
  switch (result.kind) {
    case 'accepted':
      return {
        kind: 'locus-accepted',
        deliveryId: result.deliveryId,
        executionId: result.executionId,
        locusId: result.locusId,
      }
    case 'duplicate':
      return {
        kind: 'locus-duplicate',
        deliveryId: result.deliveryId,
        locusId: result.locusId,
      }
    case 'ignored':
      return { kind: 'ignored', reason: result.reason }
    case 'control':
      return {
        kind: 'control',
        command: result.command,
        ok: result.ok === true,
        ...(result.reason === undefined ? {} : { reason: result.reason }),
        ...(result.text === undefined ? {} : { text: result.text }),
      }
    case 'refused':
      return { kind: 'unroutable', reason: result.reason }
  }
}
