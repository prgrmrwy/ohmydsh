import { createElement as h, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, IconTrashOutlineRegular, IconTriangleRightFillRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { errorText, failureText, isOk, type Api } from './api.js'
import { lineLatency, parseLatency, type LatencyState, type LineLatency } from './latency.js'
import { ensureStyles } from './styles.js'
import { UsageCard } from './UsageCard.js'
import { t, type MagpieKey } from './locales.js'
import { DEFAULT_REFRESH_MINUTES, MAX_REFRESH_MINUTES, setSidebarPreference } from './sidebar-preference.js'
import { DEFAULT_SIDEBAR_WINDOWS, SIDEBAR_WINDOW_KINDS, normalizeSidebarWindows, type SidebarWindowKind } from '../shared/sidebar-window.js'
import {
  cacheIds, cardKey, checkDiff, checkSignature, formatTime, parseCards, parseCheck, parseResetOutcome, parseResetTicket, providerOrder, readTime, ROUTING_PROVIDER, resetAccount, sameTarget,
  type Card, type CardsView, type CheckSnapshot, type ModelGroup, type ModelRow, type ResetTicket, type SettingsView, type SyncErrorKind,
} from './view-model.js'

/**
 * Magpie settings section: connection (with an advanced access mode), then
 * per-provider groups (model visibility, DSH-side default effort, read-only
 * usage cards). Cards are read once on open or after a connection write; only
 * user refreshes reread upstream usage — each card refreshes itself, and the
 * connection panel offers "Get models and usage" only while no card is shown.
 */
const SYNC_KIND: Record<SyncErrorKind, MagpieKey> = { unauthorized: 'syncKindUnauthorized', forbidden: 'syncKindForbidden', http: 'syncKindHttp', unreachable: 'syncKindUnreachable', settings: 'syncKindSettings', registration: 'syncKindRegistration' }
/** Human labels for the check kinds the host may report. */
const CHECK_KIND: Record<string, MagpieKey> = {
  ok: 'checkKindOk', unauthorized: 'checkKindUnauthorized', forbidden: 'checkKindForbidden', http: 'checkKindHttp', redirect: 'checkKindRedirect',
  unreachable: 'checkKindUnreachable', timeout: 'checkKindTimeout', 'invalid-catalog': 'checkKindInvalidCatalog', incomplete: 'checkKindIncomplete',
  invalid: 'checkKindInvalid', busy: 'checkKindBusy', pending: 'checkKindPending',
}
const ACCESS_FIELDS = ['accessClientId', 'accessClientSecret'] as const

type Target = { all: true } | { provider: string; user?: string }
type Notice = 'not-reread' | 'restricted'
/** Where a refresh outcome is shown: a provider group, or the connection panel for the all-target fallback. */
type NoteScope = string | undefined
type SettingsResult = { view?: SettingsView; error?: string }
type SettingsMutation = (body: Record<string, unknown> | ((current: SettingsView) => Record<string, unknown>)) => Promise<SettingsResult | undefined>
/** One rendered check result, bound to the draft it was produced from and to the then-active line. */
type CheckEntry = { signature: string; activeLineId: string | null; result: CheckSnapshot }
type SubmittedLine = { id?: string; baseUrl?: string; accessMode?: string; key?: string; accessClientId?: string | null; accessClientSecret?: string | null }
/** Outcome line under a card's reset area. */
type ResetStatus = { text: string; tone: 'ok' | 'error' | 'warn' }
/** A prepared confirmation: what the dialog shows and the ticket the host will honour once. */
type ResetConfirm = ResetTicket & { card: Card }

/**
 * Does this submitted list touch the active line's identity? Only then the old usage cards must
 * disappear before the request is even sent (the host writes credentials before awaiting its
 * catalog sync, which can take up to 15s).
 */
export function touchesActiveIdentity(lines: unknown[], view: SettingsView): boolean {
  const activeId = view.activeLineId
  if (!activeId) return false
  const active = (view.lines ?? []).find(line => line.id === activeId)
  if (!active) return false
  const submitted = lines.filter((line): line is SubmittedLine => !!line && typeof line === 'object')
  const entry = submitted.find(line => line.id === activeId)
  if (!entry) return true
  if (typeof entry.baseUrl === 'string' && entry.baseUrl !== (active.baseUrl ?? '')) return true
  if (typeof entry.accessMode === 'string' && entry.accessMode !== (active.accessMode ?? 'direct')) return true
  if (typeof entry.key === 'string' && entry.key !== '') return true
  return ACCESS_FIELDS.some(field => typeof entry[field] === 'string' && entry[field] !== '')
}

/** One line of the read-only snapshot: kind, model count, diff against the cache and latency. */
export function describeCheck(snapshot: CheckSnapshot, diff: { added: string[]; removed: string[] } | undefined, lastSyncAt: string | undefined): string {
  const kindKey = CHECK_KIND[snapshot.kind]
  const parts = [kindKey === undefined ? snapshot.kind : t(kindKey)]
  if (snapshot.kind === 'ok') {
    parts.push(t('checkModelCount', { n: snapshot.modelCount ?? snapshot.models?.length ?? 0 }))
    if (diff) parts.push(diff.added.length === 0 && diff.removed.length === 0
      ? (lastSyncAt ? t('checkMatchesCacheAt', { time: formatTime(lastSyncAt) }) : t('checkMatchesCache'))
      : t('checkDiffCounts', { added: diff.added.length, removed: diff.removed.length }))
  }
  if (snapshot.gatewayStatus !== undefined) parts.push(`HTTP ${snapshot.gatewayStatus}`)
  parts.push(`${snapshot.latencyMs}ms`)
  return parts.join(' · ')
}

export function MagpieSettings({ api }: { api: Api }) {
  // The stylesheet is document-level: a settings remount must never be the only
  // thing keeping the card styled (see `ensureStyles`).
  useLayoutEffect(() => { ensureStyles() })
  const [settings, setSettings] = useState<SettingsView>()
  const [settingsError, setSettingsError] = useState('')
  const [cards, setCards] = useState<CardsView>()
  const [refreshing, setRefreshing] = useState<Target>()
  const [notice, setNotice] = useState<Notice>()
  const [noteScope, setNoteScope] = useState<NoteScope>()
  const [usageAlert, setUsageAlert] = useState('')
  const [savingSettings, setSavingSettings] = useState(false)
  const [latency, setLatency] = useState<LatencyState>({ phase: 'idle' })
  const [resetConfirm, setResetConfirm] = useState<ResetConfirm>()
  const [resetBusyKey, setResetBusyKey] = useState<string>()
  const [resetConsuming, setResetConsuming] = useState(false)
  const [resetAcknowledged, setResetAcknowledged] = useState(false)
  const [resetStatuses, setResetStatuses] = useState<Record<string, ResetStatus>>({})
  const settingsRef = useRef<SettingsView | undefined>(undefined)
  const settingsVersion = useRef(0)
  const settingsLock = useRef(false)
  const cardsEpoch = useRef(0)
  const latencyEpoch = useRef(0)
  const refreshLock = useRef(false)
  const cardsRef = useRef<Card[]>([])
  cardsRef.current = cards?.cards ?? []
  const commitSettings = (view: SettingsView) => { settingsRef.current = view; setSettings(view) }
  const readCards = async (epoch: number) => {
    try {
      const response = await api({ method: 'GET', path: 'cards' })
      if (epoch === cardsEpoch.current) setCards(parseCards(response.body, response.status))
    } catch (error) {
      if (epoch === cardsEpoch.current) setCards({ status: 'error', error: errorText(error), cards: [] })
    }
  }
  /** One measurement per panel open (and after a successful line write); failures stay silent.
   * With `only`, just that saved line is re-measured and merged in — the other rows keep their
   * reading instead of all flipping to the measuring state (the line-check refresh). */
  const readLatency = async (only?: string) => {
    const epoch = ++latencyEpoch.current
    if (only === undefined) setLatency({ phase: 'measuring' })
    else setLatency(current => current.phase === 'done' ? { phase: 'done', readings: current.readings, measuring: new Set([only]) } : current)
    const settle = () => {
      // Superseded by a newer pass: drop the stale result but never leave the row stuck on measuring.
      if (only === undefined) return
      setLatency(current => current.phase === 'done' ? { phase: 'done', readings: current.readings } : current)
    }
    try {
      const response = await api({ method: 'GET', path: 'latency', ...(only === undefined ? {} : { query: { line: only } }) })
      if (epoch !== latencyEpoch.current) { settle(); return }
      const readings = isOk(response) ? parseLatency(response.body) : undefined
      if (only === undefined) { setLatency(readings ? { phase: 'done', readings } : { phase: 'failed' }); return }
      setLatency(current => {
        const merged = new Map(current.phase === 'done' ? current.readings : [])
        if (readings) for (const [id, ms] of readings) merged.set(id, ms)
        return { phase: 'done', readings: merged }
      })
    } catch {
      if (epoch !== latencyEpoch.current) { settle(); return }
      if (only === undefined) setLatency({ phase: 'failed' })
      else settle()
    }
  }
  const clearUsage = () => {
    const epoch = ++cardsEpoch.current
    cardsRef.current = []; refreshLock.current = false
    setCards(undefined); setRefreshing(undefined); setNotice(undefined); setUsageAlert('')
    return epoch
  }
  useEffect(() => {
    const version = ++settingsVersion.current
    settingsLock.current = false; setSavingSettings(false)
    settingsRef.current = undefined; setSettings(undefined); setSettingsError('')
    const epoch = clearUsage()
    void api({ method: 'GET', path: 'settings' }).then(response => {
      if (version !== settingsVersion.current) return
      if (isOk(response)) commitSettings(response.body as SettingsView)
      else setSettingsError(failureText(response))
    }, error => { if (version === settingsVersion.current) setSettingsError(errorText(error)) })
    void readCards(epoch)
    void readLatency()
    return () => { ++settingsVersion.current; ++cardsEpoch.current; ++latencyEpoch.current }
  }, [api])

  /**
   * After an isolated failure the old cards must not come back: reread the host's truth (settings
   * plus cards, both redacted) instead of restoring what the user saw before the write.
   */
  const rereadAfterFailure = async (epoch: number) => {
    try {
      const response = await api({ method: 'GET', path: 'settings' })
      if (epoch !== cardsEpoch.current) return
      if (isOk(response)) { commitSettings(response.body as SettingsView); void readCards(epoch) }
      else setSettingsError(failureText(response))
    } catch (error) { if (epoch === cardsEpoch.current) setSettingsError(errorText(error)) }
  }

  const mutateSettings: SettingsMutation = async change => {
    // Ref acquisition is synchronous: disabled props alone cannot stop same-tick writes.
    if (settingsLock.current || !settingsRef.current) return
    settingsLock.current = true; setSavingSettings(true)
    const version = ++settingsVersion.current
    const body = typeof change === 'function' ? change(settingsRef.current) : change
    const before = settingsRef.current
    const beforeActive = before.activeLineId ?? null
    const submitted = Array.isArray(body.lines) ? body.lines as unknown[] : undefined
    // Submit-time isolation: only a write that can change the active identity hides the cards.
    const isolated = submitted !== undefined && touchesActiveIdentity(submitted, before)
    const epoch = isolated ? clearUsage() : cardsEpoch.current
    try {
      const result = await postSettings(api, body)
      if (version !== settingsVersion.current) return
      const switched = !!result.view && (result.view.activeLineId ?? null) !== beforeActive
      if (result.view) {
        commitSettings(result.view)
        if (submitted !== undefined) void readLatency()
        if (isolated) void readCards(epoch)
        else if (switched) { clearUsage(); void readCards(cardsEpoch.current) }
      } else if (isolated) {
        void rereadAfterFailure(epoch)
      }
      return result
    } finally {
      if (version === settingsVersion.current) { settingsLock.current = false; setSavingSettings(false) }
    }
  }

  const renderEpoch = cardsEpoch.current
  const refresh = async (target: Target) => {
    if (refreshLock.current || renderEpoch !== cardsEpoch.current) return
    refreshLock.current = true
    const epoch = renderEpoch
    setRefreshing(target); setNotice(undefined); setUsageAlert(''); setNoteScope('all' in target ? undefined : target.provider)
    const before = cardsRef.current
    try {
      const response = await api({ method: 'POST', path: 'cards', body: target })
      if (epoch !== cardsEpoch.current) return
      // A failed refresh is not a card result: keep what was shown and say why.
      if (!isOk(response)) { setUsageAlert(t('refreshFailed', { reason: failureText(response) })); return }
      const next = parseCards(response.body, response.status)
      setCards(next)
      setNotice(noticeAfter(target, before, next))
    } catch (error) {
      if (epoch === cardsEpoch.current) setUsageAlert(t('refreshFailed', { reason: errorText(error) }))
    } finally {
      if (epoch === cardsEpoch.current) { refreshLock.current = false; setRefreshing(undefined) }
    }
  }

  const groups = settings?.groups ?? []
  const cardList = cards?.cards ?? []
  const busy = refreshing !== undefined  // Catalog first, then an all-provider usage read: the only bulk refresh left, for when no card exists yet.
  const fetchAll = async () => {
    const result = await mutateSettings({ resync: true })
    if (result?.view) await refresh({ all: true })
    else if (result?.error) { setNoteScope(undefined); setUsageAlert(result.error) }
  }
  const groupNote = (provider: string) => noteScope === provider ? { notice, alert: usageAlert } : {}
  const setResetStatus = (key: string, status: ResetStatus | undefined) => setResetStatuses(current => {
    const next = { ...current }
    if (status === undefined) delete next[key]
    else next[key] = status
    return next
  })
  /**
   * Prepare a reset: the host re-reads the card, revalidates the guard and hands
   * back a one-shot ticket. Nothing is spent until the dialog is confirmed.
   */
  const startReset = async (card: Card) => {
    const account = resetAccount(card)
    if (!account || resetBusyKey !== undefined || resetConsuming) return
    const key = cardKey(card)
    setResetBusyKey(key); setResetStatus(key, undefined)
    try {
      const response = await api({ method: 'POST', path: 'reset', body: { action: 'prepare', provider: 'codex', user: account } })
      const ticket = isOk(response) ? parseResetTicket(response.body) : undefined
      if (!ticket) { setResetStatus(key, { text: resetErrorText(response), tone: 'error' }); return }
      setResetAcknowledged(false)
      setResetConfirm({ card, ...ticket })
    } catch {
      setResetStatus(key, { text: t('resetUseReadFailed'), tone: 'error' })
    } finally { setResetBusyKey(undefined) }
  }
  /** Spend the prepared credit. Every answer is reported where the button was. */
  const confirmReset = async () => {
    if (!resetConfirm || !resetAcknowledged || resetConsuming) return
    const key = cardKey(resetConfirm.card)
    setResetConsuming(true)
    try {
      const response = await api({ method: 'POST', path: 'reset', body: { action: 'consume', ticket: resetConfirm.ticket } })
      const outcome = parseResetOutcome(response.body)
      if (!isOk(response) || !outcome) {
        setResetStatus(key, { text: resetErrorText(response), tone: response.status === 502 ? 'warn' : 'error' })
        return
      }
      if (outcome.outcome === 'reset') {
        if (outcome.cards) setCards(parseCards({ status: 'ok', cards: outcome.cards }, 200))
        setResetStatus(key, {
          text: outcome.windows === undefined ? t('resetUseSuccess') : `${t('resetUseSuccess')} · ${t('resetUseResetCode', { windows: outcome.windows })}`,
          tone: 'ok',
        })
      } else if (outcome.outcome === 'uncertain') setResetStatus(key, { text: t('resetUseUncertain'), tone: 'warn' })
      else if (outcome.outcome === 'unconsumed') setResetStatus(key, { text: t('resetUseUnconsumed', { reason: outcome.error ?? '' }), tone: 'error' })
      else if (outcome.outcome === 'kept') setResetStatus(key, { text: t('resetUseKept'), tone: 'ok' })
      else if (outcome.outcome === 'no-credit') setResetStatus(key, { text: t('resetUseNoCredit'), tone: 'error' })
      else if (outcome.outcome === 'already') setResetStatus(key, { text: t('resetUseAlready'), tone: 'error' })
      else setResetStatus(key, { text: t('resetUseUnknown', { code: outcome.code ?? '' }), tone: 'warn' })
    } catch {
      // The browser gave up before the host answered: the spend may have happened.
      setResetStatus(key, { text: t('resetUseUncertain'), tone: 'warn' })
    } finally { setResetConsuming(false); setResetConfirm(undefined) }
  }
  return h('div', { className: 'dmg-settings' },

    h('p', { className: 'dmg-intro' }, t('intro')),
    settingsError ? h('p', { className: 'dmg-error', role: 'alert' }, t('settingsReadFailed', { error: settingsError })) : null,
    settings ? h(Connection, { settings, saving: savingSettings, mutateSettings, api, latency, onRefreshLatency: (lineId: string) => { void readLatency(lineId) },
      usage: h(UsageStatus, { cards, busy, ...(noteScope === undefined ? { notice, alert: usageAlert } : {}), onFetchAll: () => { void fetchAll() }, saving: savingSettings }) })
      : settingsError ? null : h('p', { role: 'status', className: 'dmg-hint' }, t('readingSettings')),
    settings ? h(SidebarUsagePreference, { settings, saving: savingSettings, mutateSettings }) : null,
    settings ? h(ImagePreference, { settings, saving: savingSettings, mutateSettings }) : null,
    settings ? h(ImageGenHandoff, { settings, api }) : null,
    ...providerOrder(groups, cardList).map(provider => h(ProviderGroup, {
      key: provider, provider,
      group: groups.find(g => g.provider === provider),
      settings,
      cards: cardList.filter(c => c.provider === provider),
      busy, saving: savingSettings, mutateSettings, ...groupNote(provider),
      resetBusyKey, resetStatuses,
      onReset: (card: Card) => { void startReset(card) },
      onRefresh: (card: Card) => { void refresh({ provider: card.provider, ...(card.user !== undefined ? { user: card.user } : {}) }) },
    })),
    h(ResetDialog, {
      confirm: resetConfirm, acknowledged: resetAcknowledged, busy: resetConsuming,
      onAcknowledge: setResetAcknowledged,
      onCancel: () => { setResetConfirm(undefined); setResetAcknowledged(false) },
      onConfirm: () => { void confirmReset() },
    }))
}

/** What to tell the user after a 2xx refresh: unchanged read times, or a still-empty cold start. */
function noticeAfter(target: Target, before: Card[], next: CardsView): Notice | undefined {
  if ('all' in target) {
    if (next.status === 'ok' && next.cards.length === 0) return 'restricted'
    const old = new Map(before.map(c => [cardKey(c), readTime(c)]))
    return next.cards.length > 0 && next.cards.every(c => old.has(cardKey(c)) && old.get(cardKey(c)) === readTime(c)) ? 'not-reread' : undefined
  }
  const old = before.find(c => sameTarget(c, target))
  const now = next.cards.find(c => sameTarget(c, target))
  return old && now && readTime(old) === readTime(now) ? 'not-reread' : undefined
}

/**
 * Usage state inside the connection panel. Silent while cards render (each card
 * carries its own refresh); otherwise says why there are none and, when a read
 * could help, offers the one bulk action.
 */
function UsageStatus({ cards, busy, saving, notice, alert, onFetchAll }: { cards: CardsView | undefined; busy: boolean; saving: boolean; notice?: Notice | undefined; alert?: string; onFetchAll: () => void }) {
  const state = !cards ? 'loading' : cards.status !== 'ok' ? cards.status : cards.cards.length ? 'ok' : 'empty'
  const message = state === 'loading' ? t('usageReading')
    : state === 'forbidden' ? t('usageForbidden')
      : state === 'unconfigured' ? t('usageUnconfigured')
        : state === 'error' ? t('usageError')
          : state === 'empty' ? t('usageEmpty') : undefined
  const canFetch = state === 'empty' || state === 'error'
  const lines = [
    message ? h('p', { key: 'm', className: state === 'error' || state === 'forbidden' ? 'dmg-error' : 'dmg-hint', role: 'status' }, message) : null,
    cards?.error && state !== 'ok' ? h('p', { key: 'e', className: 'dmg-error' }, cards.error) : null,
    state === 'empty' && notice === 'restricted' ? h('p', { key: 'r', className: 'dmg-hint' }, t('restrictedHint')) : null,
    notice === 'not-reread' ? h('p', { key: 'n', className: 'dmg-hint', role: 'status' }, t('notReread')) : null,
    busy && canFetch ? h('p', { key: 'b', className: 'dmg-hint', role: 'status' }, t('rereading')) : null,
    alert ? h('p', { key: 'a', className: 'dmg-error', role: 'alert', 'data-usage-alert': '' }, alert) : null,
  ].filter(Boolean)
  if (!lines.length && !canFetch) return null
  return h('div', { className: 'dmg-usage', 'data-usage-state': state, 'aria-label': t('usageLabel') },
    ...lines,
    canFetch ? h('div', { className: 'dmg-row' },
      h('button', { type: 'button', className: 'dmg-button', disabled: busy || saving, onClick: onFetchAll }, t('fetchModelsAndUsage'))) : null)
}

/**
 * Why the host or the gateway said no, in the page's words. The host's codes are
 * fixed strings; anything else falls back to its (already redacted) message.
 */
export function resetErrorText(response: { status: number; body: unknown }): string {
  const reason = (response.body as { error?: unknown } | null)?.error
  const code = typeof reason === 'string' ? reason : ''
  if (code === 'MAGPIE_RESET_BUSY') return t('resetUseBusy')
  if (code === 'MAGPIE_RESET_UNCERTAIN' || code.startsWith('MAGPIE_RESET_UNCERTAIN:')) return t('resetUseUncertain')
  if (code === 'MAGPIE_RESET_GUARD') return t('resetUseGuard')
  if (code === 'MAGPIE_RESET_UNAVAILABLE' || code === 'MAGPIE_RESET_CREDIT_GONE') return t('resetUseUnavailable')
  if (code === 'MAGPIE_RESET_REFRESH') return t('resetUseRefresh')
  if (code === 'MAGPIE_RESET_TICKET_INVALID') return t('resetUseTicketInvalid')
  if (code === 'MAGPIE_RESET_TICKET_EXPIRED') return t('resetUseTicketExpired')
  if (code.startsWith('MAGPIE_RESET_READ_FAILED')) return t('resetUseReadFailed')
  return failureText(response)
}

/**
 * The confirmation of an irreversible spend. Rendered as an open `<dialog>` inside
 * a backdrop: the shell has no modal service, and a plain element keeps the page
 * testable without `showModal`. The confirm button stays inert until the box is ticked.
 */
function ResetDialog({ confirm, acknowledged, busy, onAcknowledge, onCancel, onConfirm }: {
  confirm: ResetConfirm | undefined; acknowledged: boolean; busy: boolean
  onAcknowledge: (acknowledged: boolean) => void; onCancel: () => void; onConfirm: () => void
}) {
  if (!confirm) return null
  const { card } = confirm
  return h('div', { className: 'dmg-modal-backdrop', 'data-reset-dialog': '' },
    h('dialog', { open: true, className: 'dmg-modal', 'aria-labelledby': 'dmg-reset-title' },
      h('h3', { id: 'dmg-reset-title' }, t('resetUseConfirmTitle')),
      h('p', { className: 'dmg-hint', 'data-reset-account': '' }, `${t('resetUseAccount')}：${card.user ?? ''}`),
      confirm.weeklyUsedPercent === undefined ? null : h('p', { className: 'dmg-hint', 'data-reset-weekly': '' },
        `${t('resetUseWeekly')} ${Math.round(confirm.weeklyUsedPercent)}%`),
      confirm.creditExpiresAt === undefined ? null : h('p', { className: 'dmg-hint', 'data-reset-credit': '' }, t('resetCreditExpires', { date: formatTime(confirm.creditExpiresAt) })),
      h('p', { className: 'dmg-warn' }, t('resetUseWarning')),
      h('label', { className: 'dmg-check-row' },
        h('input', { type: 'checkbox', checked: acknowledged, 'data-reset-acknowledge': '', onChange: (e: { target: { checked: boolean } }) => onAcknowledge(e.target.checked) }),
        h('span', null, t('resetUseAcknowledge'))),
      h('div', { className: 'dmg-row' },
        h('button', { type: 'button', className: 'dmg-button', onClick: onCancel }, t('cancel')),
        h('button', { type: 'button', className: 'dmg-button', 'data-reset-confirm': '', disabled: !acknowledged || busy, onClick: onConfirm },
          busy ? t('resetUseConfirming') : t('resetUseConfirm')))))
}

async function postSettings(api: Api, body: Record<string, unknown>): Promise<SettingsResult> {  try {
    const response = await api({ method: 'POST', path: 'settings', body })
    if (isOk(response)) return { view: response.body as SettingsView }
    return { error: response.status === 409 ? t('envKeyReadonly') : t('notSaved', { reason: failureText(response) }) }
  } catch (error) { return { error: t('notSaved', { reason: errorText(error) }) } }
}

type AccessMode = 'direct' | 'cloudflare'
const ACCESS_MODES: { id: AccessMode; labelKey: MagpieKey }[] = [{ id: 'direct', labelKey: 'direct' }, { id: 'cloudflare', labelKey: 'cloudflareAccess' }]
const hostnameOf = (baseUrl: string) => { try { return new URL(baseUrl).hostname || baseUrl } catch { return baseUrl || t('hostnameUnset') } }

interface LineDraft {
  draftId: string; id?: string; baseUrl: string; accessMode: AccessMode; savedAccess: boolean
  keyConfigured: boolean; keyWritable: boolean; apiKey: string
  accessConfigured: boolean; accessWritable: boolean; accessClientId: string; accessClientSecret: string
  /** Host-reported completeness of the saved line (never of the unsaved draft). */
  complete: boolean
}

function lineDrafts(settings: SettingsView): LineDraft[] {
  const configured = (access: { clientId?: { configured?: boolean }; clientSecret?: { configured?: boolean } } | undefined) => access?.clientId?.configured === true || access?.clientSecret?.configured === true
  const source = (settings.lines ?? []).map(line => ({ id: line.id, baseUrl: line.baseUrl ?? '', accessMode: (line.accessMode ?? 'direct') as AccessMode, key: line.key, access: line.access, complete: line.complete !== false }))
  return source.map((line, index) => ({
    draftId: line.id ?? `new-${index}`, ...(line.id ? { id: line.id } : {}), baseUrl: line.baseUrl, accessMode: line.accessMode,
    savedAccess: line.accessMode === 'cloudflare', keyConfigured: line.key?.configured === true, keyWritable: line.key?.writable !== false, apiKey: '',
    accessConfigured: configured(line.access), accessWritable: line.access?.clientId?.writable !== false && line.access?.clientSecret?.writable !== false,
    accessClientId: '', accessClientSecret: '', complete: line.complete,
  }))
}
const lineSignature = (draft: LineDraft) => JSON.stringify([draft.id ?? null, draft.baseUrl.trim(), draft.accessMode])

function Connection({ settings, saving, mutateSettings, api, usage, latency, onRefreshLatency }: { settings: SettingsView; saving: boolean; mutateSettings: SettingsMutation; api: Api; usage: ReactNode; latency: LatencyState; onRefreshLatency: (lineId: string) => void }) {
  const baseline = lineDrafts(settings)
  const [drafts, setDrafts] = useState<LineDraft[]>(baseline)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [message, setMessage] = useState<{ text: string; failed: boolean }>()
  // Save-time position of the pending (unsaved) draft: it keeps the row expanded
  // across the response that replaces its synthetic id with the host-assigned id.
  const pendingDraftId = useRef<string | null>(null)
  const pendingIndex = useRef<number | null>(null)
  const awaitingSave = useRef(false)
  // An isolated failure rereads settings from the host; the user's unsaved edits
  // must survive that reread (a failed save keeps the drafts as typed).
  const keepDrafts = useRef(false)
  const [checks, setChecks] = useState<Record<string, CheckEntry>>({})
  const [checking, setChecking] = useState<string>()
  const [checkErrors, setCheckErrors] = useState<Record<string, string>>({})
  const [checkUnsupported, setCheckUnsupported] = useState(false)
  const checkLock = useRef(false)
  const checkEpoch = useRef(0)
  useEffect(() => {
    const next = lineDrafts(settings)
    const preserve = keepDrafts.current
    keepDrafts.current = false
    if (preserve) {
      // Keep the typed edits, but adopt identity/completeness the host may have
      // persisted before the failed write (a partial save can assign an id).
      setDrafts(current => current.length === next.length
        ? current.map((draft, position) => {
            const saved = next[position]!
            return { ...draft, ...(saved.id ? { id: saved.id } : {}), complete: saved.complete, keyConfigured: saved.keyConfigured, keyWritable: saved.keyWritable, accessConfigured: saved.accessConfigured, accessWritable: saved.accessWritable }
          })
        : current)
    } else setDrafts(next)
    if (awaitingSave.current) {
      awaitingSave.current = false
      const index = pendingIndex.current
      pendingIndex.current = null
      setExpanded(current => current && next.some(draft => draft.draftId === current) ? current : (index !== null && next[index] ? next[index]!.draftId : null))
      pendingDraftId.current = null
    } else {
      setExpanded(current => current && next.some(draft => draft.draftId === current) ? current : null)
    }
  }, [settings])
  // Legacy hosts have no line list: keep line 1 marked active. A v2 host that
  // reports a null/absent active line (nothing complete) must show no marker.
  const activeId = settings.activeLineId ?? null
  const update = (draftId: string, patch: Partial<LineDraft>) => setDrafts(current => current.map(draft => draft.draftId === draftId ? { ...draft, ...patch } : draft))
  const move = (index: number, delta: number) => setDrafts(current => {
    const target = index + delta; if (target < 0 || target >= current.length) return current
    const next = [...current]; const swap = next[index]!; next[index] = next[target]!; next[target] = swap; return next
  })
  const remove = (draftId: string) => setDrafts(current => {
    if (current.length <= 1) return current
    if (pendingDraftId.current === draftId) pendingDraftId.current = null
    return current.filter(draft => draft.draftId !== draftId)
  })
  const add = () => setDrafts(current => {
    const draft: LineDraft = { draftId: `new-${current.length}-${Date.now()}`, baseUrl: '', accessMode: 'direct', savedAccess: false, keyConfigured: false, keyWritable: true, apiKey: '', accessConfigured: false, accessWritable: true, accessClientId: '', accessClientSecret: '', complete: false }
    pendingDraftId.current = draft.draftId
    setExpanded(draft.draftId); return [...current, draft]
  })
  const dirty = drafts.length !== baseline.length || drafts.some((draft, index) => {
    const before = baseline[index]
    return !before || lineSignature(draft) !== lineSignature(before) || !!draft.apiKey
      || (draft.accessMode === 'cloudflare' && (!!draft.accessClientId || !!draft.accessClientSecret))
      || (draft.accessMode === 'direct' && draft.savedAccess)
  })
  const dropChecks = () => { checkEpoch.current++; checkLock.current = false; setChecking(undefined); setChecks({}); setCheckErrors({}) }
  const post = async (body: Record<string, unknown>, done: string | ((view: SettingsView) => string)) => {
    setMessage(undefined)
    const result = await mutateSettings(body)
    if (!result?.view) { awaitingSave.current = false; pendingIndex.current = null; keepDrafts.current = true }
    if (!result) return
    if (result.view) setMessage({ text: typeof done === 'function' ? done(result.view) : done, failed: false })
    else setMessage({ text: result.error!, failed: true })
  }
  const savedLabel = (view: SettingsView) => {
    const index = (view.lines ?? []).findIndex(line => line.id === view.activeLineId)
    return index >= 0 ? t('savedLine', { n: index + 1 }) : t('savedNoActive')
  }
  const save = () => {
    // A save attempt retires every snapshot: the checked draft is about to become the saved one,
    // and a failed save must not leave a result that no longer matches what the row shows.
    dropChecks()
    const pending = drafts.findIndex(draft => draft.draftId === pendingDraftId.current && !draft.id)
    pendingIndex.current = pending >= 0 ? pending : null
    awaitingSave.current = true
    const lines = drafts.map(draft => ({
      ...(draft.id ? { id: draft.id } : {}),
      baseUrl: draft.baseUrl.trim(), accessMode: draft.accessMode,
      ...(draft.apiKey ? { key: draft.apiKey } : {}),
      ...(draft.accessMode === 'cloudflare'
        ? { ...(draft.accessClientId ? { accessClientId: draft.accessClientId } : {}), ...(draft.accessClientSecret ? { accessClientSecret: draft.accessClientSecret } : {}) }
        : (draft.savedAccess ? { accessClientId: null, accessClientSecret: null } : {})),
    }))
    void post({ lines }, view => { dropChecks(); return savedLabel(view) })
  }
  const runCheck = async (draft: LineDraft) => {
    if (checkLock.current || checkUnsupported) return
    checkLock.current = true
    const epoch = ++checkEpoch.current
    const signature = checkSignature(draft)
    setChecking(draft.draftId)
    setCheckErrors(current => { const next = { ...current }; delete next[draft.draftId]; return next })
    try {
      const body: Record<string, unknown> = { baseUrl: draft.baseUrl.trim(), accessMode: draft.accessMode }
      if (draft.id) body.id = draft.id
      if (draft.apiKey) body.key = draft.apiKey
      if (draft.accessMode === 'cloudflare') {
        if (draft.accessClientId) body.accessClientId = draft.accessClientId
        if (draft.accessClientSecret) body.accessClientSecret = draft.accessClientSecret
      }
      const response = await api({ method: 'POST', path: 'line-check', body })
      if (epoch !== checkEpoch.current) return
      if (response.status === 404) { setCheckUnsupported(true); return }
      const snapshot = parseCheck(response.body)
      if (!snapshot) {
        setCheckErrors(current => ({ ...current, [draft.draftId]: isOk(response) ? t('checkUnparsable') : failureText(response) }))
        return
      }
      setChecks(current => ({ ...current, [draft.draftId]: { signature, activeLineId: activeId, result: snapshot } }))
      // A completed check is a fresh network sample of this line: re-measure just that saved
      // line (unsaved drafts have no reading row, so they trigger nothing).
      if (draft.id) onRefreshLatency(draft.id)
    } catch (error) {
      if (epoch === checkEpoch.current) setCheckErrors(current => ({ ...current, [draft.draftId]: t('checkFailed', { reason: errorText(error) }) }))
    } finally {
      if (epoch === checkEpoch.current) { checkLock.current = false; setChecking(undefined) }
    }
  }
  const clearCheck = (draftId: string) => {
    checkEpoch.current++
    setChecks(current => { const next = { ...current }; delete next[draftId]; return next })
    setCheckErrors(current => { const next = { ...current }; delete next[draftId]; return next })
  }
  const catalogIds = cacheIds(settings.groups)
  return h('section', { className: 'dmg-panel', 'aria-label': t('connection') },
    h('div', { className: 'dmg-head' },
      h('h3', null, t('connection')),
      h('span', { className: 'dmg-info', role: 'img', tabIndex: 0, 'aria-label': t('infoText'), title: t('infoText') }, 'ⓘ')),
    drafts.length === 0 ? h('p', { className: 'dmg-hint' }, t('noLines')) : null,
    h('div', { className: 'dmg-lines' },
      ...drafts.map((draft, index) => {
        const entry = checks[draft.draftId]
        const fresh = entry && entry.signature === checkSignature(draft) && entry.activeLineId === activeId ? entry : undefined
        return h(LineCard, {
          key: draft.draftId, draft, index, total: drafts.length, saving,
          active: !!draft.id && draft.id === activeId,
          expanded: expanded === draft.draftId,
          latency: lineLatency(latency, draft),
          checking: checking === draft.draftId, checkDisabled: checking !== undefined || checkUnsupported,
          check: fresh?.result, checkError: checkErrors[draft.draftId],
          diff: fresh?.result && catalogIds.length > 0 && settings.lastSyncAt ? checkDiff(fresh.result, catalogIds) : undefined,
          lastSyncAt: settings.lastSyncAt,
          onToggle: () => setExpanded(current => current === draft.draftId ? null : draft.draftId),
          onChange: (patch: Partial<LineDraft>) => update(draft.draftId, patch),
          onMove: (delta: number) => move(index, delta),
          onRemove: () => remove(draft.draftId),
          onCheck: () => { void runCheck(draft) },
          onClearCheck: () => clearCheck(draft.draftId),
        })
      })),
    h('div', { className: 'dmg-row' },
      h('button', { type: 'button', className: 'dmg-button', disabled: saving, onClick: add }, drafts.length ? t('addBackupLine') : t('addLine'))),
    h('div', { className: 'dmg-row' },
      h('button', { type: 'button', className: 'dmg-button', disabled: saving || !dirty, onClick: save }, saving ? t('saving') : t('save')),
      h('button', { type: 'button', className: 'dmg-button', disabled: saving, onClick: () => { void post({ resync: true }, t('modelsRefreshed')) } }, t('refreshModels'))),
    h(SyncStatus, { settings }),
    message ? h('p', { className: message.failed ? 'dmg-error' : 'dmg-ok', ...(message.failed ? { role: 'alert' } : {}) }, message.text) : null,
    usage)
}

function iconButton(name: string, icon: ReactNode, lineLabel: string, disabled: boolean, onClick: () => void, reason?: string) {
  const action = t('lineAction', { action: name, line: lineLabel })
  const label = disabled && reason ? t('lineActionReason', { action, reason }) : action
  const button = h('button', { type: 'button', className: 'dmg-icon-button', 'aria-label': label, 'data-action': name, disabled, onClick },
    h('span', { className: 'dmg-icon', 'aria-hidden': true }, icon))
  return disabled ? button : h(Tooltip, { label: action, children: button })
}

/** Per-row latency cell: 4 signal bars plus the reading; only rows that should have a reading are non-idle. */
function LatencySlot({ latency }: { latency: LineLatency }) {
  const attrs: Record<string, string> = { className: 'dmg-latency', 'data-latency': '', 'data-latency-state': latency.state }
  const level = latency.level ?? 0
  if (latency.state === 'done') {
    attrs['data-latency-level'] = String(level)
    attrs['data-latency-ms'] = latency.ms === null || latency.ms === undefined ? '' : String(latency.ms)
  }
  const reading = latency.state === 'done' && latency.ms !== null && latency.ms !== undefined
  const text = latency.state === 'measuring' ? t('latencyMeasuring') : latency.state === 'failed' ? '—' : latency.state === 'done' ? (reading ? `${latency.ms} ms` : t('latencyTimeout')) : ''
  const title = latency.state === 'done' ? (reading ? t('latencyTitle', { ms: latency.ms ?? 0 }) : t('latencyTitleTimeout')) : undefined
  return h('span', { ...attrs, ...(title ? { title } : {}) },
    reading ? h('span', { className: 'dmg-bars', 'aria-hidden': true, 'data-level': String(level) },
      ...[0, 1, 2, 3].map(index => h('i', { key: index, 'data-on': index < level ? 'true' : 'false' }))) : null,
    h('span', { className: 'dmg-latency-text' }, text))
}

function LineCard({ draft, index, total, saving, active, expanded, latency, checking, checkDisabled, check, checkError, diff, lastSyncAt, onToggle, onChange, onMove, onRemove, onCheck, onClearCheck }: {
  draft: LineDraft; index: number; total: number; saving: boolean; active: boolean; expanded: boolean; latency: LineLatency
  checking: boolean; checkDisabled: boolean; check?: CheckSnapshot | undefined; checkError?: string | undefined
  diff?: { added: string[]; removed: string[] } | undefined; lastSyncAt?: string | undefined
  onToggle: () => void; onChange: (patch: Partial<LineDraft>) => void; onMove: (delta: number) => void; onRemove: () => void
  onCheck: () => void; onClearCheck: () => void
}) {
  const diffParts = diff ? [
    diff.added.length ? h('p', { key: 'added', className: 'dmg-hint' }, t('diffAdded', { list: diff.added.join(t('listSeparator')) })) : null,
    diff.removed.length ? h('p', { key: 'removed', className: 'dmg-hint' }, t('diffRemoved', { list: diff.removed.join(t('listSeparator')) })) : null,
  ].filter(Boolean) : []
  const lineLabel = String(index + 1)
  const bodyId = `dmg-line-body-${draft.draftId}`
  return h('div', { className: 'dmg-line', 'data-line-id': draft.id, 'data-draft': draft.id ? undefined : '', 'data-expanded': expanded ? 'true' : 'false' },
    h('div', { className: 'dmg-line-head' },
      h('button', { type: 'button', className: 'dmg-line-toggle', 'aria-expanded': expanded, ...(expanded ? { 'aria-controls': bodyId } : {}), 'data-toggle': '', onClick: onToggle },
        h('span', { className: 'dmg-chevron', 'aria-hidden': true }, h(IconTriangleRightFillRegular, null)),
        h('span', { className: 'dmg-line-index' }, t('lineIndex', { n: lineLabel })),
        active ? h('span', { className: 'dmg-active', role: 'img', 'aria-label': t('currentLine'), title: t('currentLine'), 'data-active-line': draft.id }) : null,
        draft.id && !draft.complete ? h('span', { className: 'dmg-unset', 'data-line-incomplete': '' }, t('unconfigured')) : null,
        h('span', { className: 'dmg-line-title' }, `${hostnameOf(draft.baseUrl)}${draft.id ? '' : t('unsaved')}`),
        h(LatencySlot, { latency })),
      h('div', { className: 'dmg-line-actions' },
        iconButton(t('moveUp'), h(IconChevronUpOutlineRegular, null), lineLabel, saving || index === 0, () => onMove(-1), t('firstLine')),
        iconButton(t('moveDown'), h(IconChevronDownOutlineRegular, null), lineLabel, saving || index === total - 1, () => onMove(1), t('lastLine')),
        iconButton(t('remove'), h(IconTrashOutlineRegular, null), lineLabel, saving || total <= 1, onRemove, t('onlyLine')))),
    expanded ? h('div', { className: 'dmg-line-body', id: bodyId },
      h('label', { className: 'dmg-field' }, h('span', null, t('baseUrlLabel')),
        h('input', { className: 'dmg-input', value: draft.baseUrl, disabled: saving, placeholder: 'http://127.0.0.1:3425/v1', onChange: (e: { target: { value: string } }) => onChange({ baseUrl: e.target.value }) })),
      h('label', { className: 'dmg-field' }, h('span', null, t('apiKeyLabel', { state: `${draft.keyConfigured ? t('configured') : t('notConfigured')}${draft.keyWritable ? '' : t('readonlyFromEnv')}` })),
        h('input', { className: 'dmg-input', type: 'password', autoComplete: 'off', value: draft.apiKey, disabled: saving || !draft.keyWritable,
          placeholder: draft.keyConfigured ? t('keepBlank') : t('required'), onChange: (e: { target: { value: string } }) => onChange({ apiKey: e.target.value }) })),
      h('div', { className: 'dmg-check', 'data-check': '' },
        h('div', { className: 'dmg-row' },
          h('button', {
            type: 'button', className: 'dmg-button', 'data-check-run': '',
            disabled: saving || checkDisabled || draft.baseUrl.trim() === '', onClick: onCheck,
          }, checking ? t('checking') : t('checkLine')),
          check ? h('button', { type: 'button', className: 'dmg-button', disabled: saving || checking, onClick: onClearCheck }, t('clear')) : null),
        h('p', { className: 'dmg-hint' }, t('checkReadonly')),
        checkError ? h('p', { className: 'dmg-error' }, checkError) : null,
        check ? h('p', { className: 'dmg-check-line', 'data-check-kind': check.kind }, describeCheck(check, diff, lastSyncAt)) : null,
        check?.reason ? h('p', { className: 'dmg-hint', 'data-check-reason': '' }, check.reason) : null,
        check?.models?.length ? h('details', { className: 'dmg-check-models' },
          h('summary', null, t('modelIds', { n: check.models.length })),
          ...diffParts,
          h('p', { className: 'dmg-hint' }, check.models.map(model => model.id).join('、'))) : null),
      h('details', { className: 'dmg-advanced', open: true, 'data-advanced': '' },
        h('summary', null, t('advanced')),
        h('div', { className: 'dmg-advanced-body' },
          h('label', { className: 'dmg-field' }, h('span', null, `${t('accessMode')}${draft.accessWritable ? '' : t('accessReadonly')}`),
            h('select', { className: 'dmg-select', 'aria-label': t('accessMode'), value: draft.accessMode, disabled: saving || !draft.accessWritable,
              onChange: (e: { target: { value: string } }) => onChange({ accessMode: e.target.value as AccessMode }) },
            ...ACCESS_MODES.map(mode => h('option', { key: mode.id, value: mode.id }, t(mode.labelKey))))),
          draft.accessMode === 'direct'
            ? h('p', { className: 'dmg-hint' }, draft.savedAccess ? t('directHintClears') : t('directHint'))
            : h('p', { className: 'dmg-hint' }, t('cloudflareHint')),
          ...(draft.accessMode === 'cloudflare' ? ([
            ['Access Client ID', draft.accessClientId, 'accessClientId'],
            ['Access Client Secret', draft.accessClientSecret, 'accessClientSecret'],
          ] as const).map(([label, value, field]) => h('label', { key: label, className: 'dmg-field' },
            h('span', null, t('accessFieldLabel', { field: label, state: `${draft.accessConfigured ? t('configured') : t('notConfigured')}${draft.accessWritable ? '' : t('readonlyFromEnv')}` })),
            h('input', { className: 'dmg-input', type: 'password', autoComplete: 'off', value,
              disabled: saving || !draft.accessWritable, placeholder: t('keepBlank'),
              onChange: (e: { target: { value: string } }) => onChange({ [field]: e.target.value } as Partial<LineDraft>) }))) : [])))) : null)
}

function SyncStatus({ settings }: { settings: SettingsView }) {
  const count = (settings.groups ?? []).reduce((n, g) => n + g.models.length, 0)
  const rejected = settings.rejectedOwners ?? []
  const registration = settings.routeRegistrationError
  return h('div', { className: 'dmg-meta', 'data-sync': '' },
    settings.lastSyncAt ? h('p', null, t('modelsCount', { n: count }), h('time', { dateTime: settings.lastSyncAt }, formatTime(settings.lastSyncAt))) : null,
    settings.lastSyncError ? h('p', { className: 'dmg-error' },
      t('syncFailed', { kind: settings.lastSyncErrorKind ? t('syncFailedKind', { kind: t(SYNC_KIND[settings.lastSyncErrorKind] ?? 'syncKindHttp') }) : '', error: settings.lastSyncError })) : null,
    registration ? h('p', { className: 'dmg-error', role: 'alert' },
      t('routeRegistrationFailed', { code: registration.code, route: registration.route ? `, ${registration.route}` : '' })) : null,
    settings.knownOwnersReset ? h('p', { className: 'dmg-hint' }, t('ownersReset')) : null,
    settings.ownerLimitReached ? h('p', { className: 'dmg-hint' },
      t('ownerLimitReached', { list: rejected.join(t('listSeparator')) })) : null)
}

interface GroupProps {
  provider: string; group: ModelGroup | undefined; settings: SettingsView | undefined; cards: Card[]; busy: boolean
  saving: boolean; mutateSettings: SettingsMutation; onRefresh: (card: Card) => void; onReset: (card: Card) => void
  resetBusyKey?: string | undefined; resetStatuses?: Record<string, ResetStatus>
  notice?: Notice | undefined; alert?: string
}

function ProviderGroup({ provider, group, settings, cards, busy, saving, mutateSettings, onRefresh, onReset, resetBusyKey, resetStatuses, notice, alert }: GroupProps) {
  const [error, setError] = useState('')
  const saved = settings?.visibleModels ?? {}
  const following = !Object.hasOwn(saved, provider)
  const models = group?.models ?? []
  const post = async (body: Parameters<SettingsMutation>[0]) => {
    setError('')
    const result = await mutateSettings(body)
    if (result?.error) setError(result.error)
  }
  // Build the replacement map only after taking the page lock, from the latest response.
  const setVisible = (model: ModelRow, visible: boolean) => {
    void post(view => {
      const saved = view.visibleModels ?? {}
      const models = view.groups?.find(g => g.provider === provider)?.models ?? []
      const current = Object.hasOwn(saved, provider) ? saved[provider]! : models.map(m => m.id)
      const next = visible ? [...new Set([...current, model.id])] : current.filter(id => id !== model.id)
      return { visibleModels: { ...saved, [provider]: next } }
    })
  }
  const follow = () => {
    void post(view => {
      const rest = { ...view.visibleModels }
      delete rest[provider]
      return { visibleModels: rest }
    })
  }
  const routing = provider === ROUTING_PROVIDER
  const title = routing ? t('routingGroupsTitle') : provider
  return h('section', { className: 'dmg-panel', 'data-provider': provider, 'aria-label': title },
    h('div', { className: 'dmg-head' },
      h('h3', null, title),
      group && !following ? h('button', { type: 'button', className: 'dmg-button', disabled: saving, onClick: follow }, t('followCatalog')) : null),
    routing ? h('p', { className: 'dmg-hint' }, t('routingGroupsHint')) : null,
    group ? h('p', { className: 'dmg-hint' }, following ? t('visibilityFollow') : t('visibilityManual')) : null,
    models.length ? h('div', { className: 'dmg-models' }, ...models.map(model => h(ModelLine, {
      key: model.id, model, disabled: saving,
      visible: model.visible ?? (following || (saved[provider] ?? []).includes(model.id)),
      effort: settings?.defaultEfforts?.[model.id],
      image: model.image === true,
      imageDeclared: model.imageDeclared === true,
      onVisible: (visible: boolean) => setVisible(model, visible),
      onEffort: (effort: string | null) => { void post({ defaultEffort: { model: model.id, effort } }) },
      onImage: (image: boolean) => { void post({ imageModel: { model: model.id, image } }) },
    }))) : null,
    cards.length ? h('div', { className: 'dmg-cards' }, ...cards.map(card => h(UsageCard, {
      key: cardKey(card), card, busy, disabled: saving,
      resetBusy: resetBusyKey === cardKey(card),
      ...(resetStatuses?.[cardKey(card)] === undefined ? {} : { resetStatus: resetStatuses[cardKey(card)] }),
      onRefresh: () => onRefresh(card), onReset: () => onReset(card),
    }))) : null,
    notice === 'not-reread' ? h('p', { className: 'dmg-hint', role: 'status' }, t('notReread')) : null,
    alert ? h('p', { className: 'dmg-error', role: 'alert', 'data-usage-alert': '' }, alert) : null,
    error ? h('p', { className: 'dmg-error', role: 'alert' }, error) : null)
}

function ModelLine({ model, visible, effort, image, imageDeclared, disabled, onVisible, onEffort, onImage }: {
  model: ModelRow; visible: boolean; effort: string | undefined; image: boolean; imageDeclared: boolean; disabled: boolean
  onVisible: (visible: boolean) => void; onEffort: (effort: string | null) => void; onImage: (image: boolean) => void
}) {
  const efforts = model.efforts ?? []
  // Stale = saved but no longer offered by the gateway (design D7: the client judges this itself).
  const stale = effort !== undefined && !efforts.includes(effort)
  const label = model.name || model.id
  return h('div', { className: 'dmg-model', 'data-model': model.id },
    h('label', { className: 'dmg-model-name' },
      h('input', { type: 'checkbox', checked: visible, disabled, 'data-role': 'visible', 'aria-label': t('showInPicker', { label }), onChange: (e: { target: { checked: boolean } }) => onVisible(e.target.checked) }),
      h('span', null, label),
      model.name && model.name !== model.id ? h('code', null, model.id) : null,
      model.routingKind ? h('span', { className: 'dmg-hint', 'data-routing-kind': model.routingKind }, t(model.routingKind === 'auto' ? 'routingKindAuto' : 'routingKindCustom')) : null),
    // An empty gateway declaration is a gap the user may fill; an explicit one is a fact
    // and the switch only reports it. The switch sits next to the effort select as an icon.
    h('label', { className: 'dmg-image', title: imageDeclared ? t('imageInputDeclared', { label }) : t('imageInputAria', { label }), 'data-image-declared': imageDeclared ? 'true' : 'false' },
      h('input', { type: 'checkbox', checked: image, disabled: disabled || imageDeclared, 'data-role': 'image', 'aria-label': imageDeclared ? t('imageInputDeclared', { label }) : t('imageInputAria', { label }), onChange: (e: { target: { checked: boolean } }) => onImage(e.target.checked) }),
      h('span', { className: 'dmg-image-glyph', 'aria-hidden': 'true' },
        h('span', { className: 'dmg-image-icon' }))),
    efforts.length ? h('select', {
      className: 'dmg-select', 'aria-label': t('defaultEffortAria', { label }), disabled,
      value: effort ?? '', onChange: (e: { target: { value: string } }) => onEffort(e.target.value === '' ? null : e.target.value),
    },
    h('option', { value: '' }, t('defaultEffortNone')),
    stale ? h('option', { value: effort, disabled: true }, t('effortStale', { effort })) : null,
    ...efforts.map(id => h('option', { key: id, value: id }, id))) : null)
}

/**
 * The global image policy: a model the gateway declared nothing about accepts
 * images unless the user says otherwise, and one model row can still except
 * itself. A gateway declaration is never overruled from here.
 */
function ImagePreference({ settings, saving, mutateSettings }: {
  settings: SettingsView; saving: boolean; mutateSettings: SettingsMutation
}) {
  const [failed, setFailed] = useState('')
  const enabled = settings.imageDefault !== false
  const toggle = async () => {
    setFailed('')
    const result = await mutateSettings({ imageDefault: !enabled })
    if (result?.error) setFailed(result.error)
  }
  return h('section', { className: 'dmg-panel', 'data-image-default': '' },
    h('h3', null, t('imageDefaultTitle')),
    h('label', null,
      h('input', { type: 'checkbox', checked: enabled, disabled: saving, 'aria-label': t('imageDefaultAria'), onChange: () => { void toggle() } }),
      h('span', null, t('imageDefaultLabel'))),
    h('p', { className: 'dmg-hint' }, t('imageDefaultHint')),
    failed ? h('p', { className: 'dmg-error', role: 'alert' }, failed) : null)
}

interface ImageLine { lineId: string; status: 'available' | 'none' | 'access' | 'incomplete' | 'error'; models?: { id: string; edit: boolean }[]; reason?: string }
type CopyState = Record<string, 'copied' | 'failed'>

/**
 * Image-generation handoff (spec「生图交接区块」): which lines can draw and what to paste into an
 * image plugin. The connector never configures that plugin; it only offers copies. A key is fetched
 * on click, written to the clipboard and dropped: it never reaches state or the DOM.
 */
function ImageGenHandoff({ settings, api }: { settings: SettingsView; api: Api }) {
  const [lines, setLines] = useState<ImageLine[] | undefined>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copy, setCopy] = useState<CopyState>({})
  const identity = JSON.stringify((settings.lines ?? []).map(line => [line.id, line.baseUrl, line.accessMode, line.key?.configured, line.complete]))
  const load = async (refresh: boolean) => {
    setBusy(true); setError('')
    try {
      const response = await api(refresh ? { method: 'POST', path: 'image-lines', body: { refresh: true } } : { method: 'GET', path: 'image-lines' })
      if (!isOk(response)) { setError(failureText(response)); return }
      setLines(((response.body as { lines?: ImageLine[] } | null)?.lines) ?? [])
    } catch (caught) { setError(errorText(caught)) } finally { setBusy(false) }
  }
  useEffect(() => { void load(false) }, [identity])
  const mark = (id: string, state: 'copied' | 'failed') => {
    setCopy(current => ({ ...current, [id]: state }))
    setTimeout(() => setCopy(current => { const next = { ...current }; delete next[id]; return next }), 2000)
  }
  const write = async (id: string, text: () => Promise<string>) => {
    try { await navigator.clipboard.writeText(await text()); mark(id, 'copied') } catch { mark(id, 'failed') }
  }
  const copyKey = (lineId: string) => write(`key:${lineId}`, async () => {
    const response = await api({ method: 'POST', path: 'line-key', body: { lineId } })
    const key = (response.body as { key?: unknown } | null)?.key
    if (!isOk(response) || typeof key !== 'string' || !key) throw new Error('unavailable')
    return key
  })
  const button = (id: string, label: string, onClick: () => void) => h('button', { key: id, type: 'button', className: 'dmg-button', 'data-copy': id, 'aria-label': label, onClick },
    copy[id] === 'copied' ? t('imageGenCopied') : copy[id] === 'failed' ? t('imageGenCopyFailed') : t('imageGenCopy'))
  /** One label · value · copy row of the field grid; the label cell stays empty for follow-up models. */
  const field = (id: string, label: string, value: ReturnType<typeof h>, copyLabel: string, onCopy: () => void) => [
    h('span', { key: `${id}:l`, className: 'dmg-ig-label' }, label),
    h('span', { key: `${id}:v`, className: 'dmg-ig-value' }, value),
    button(id, copyLabel, onCopy),
  ]
  const index = new Map((settings.lines ?? []).map((line, i) => [line.id, { line, n: i + 1 }]))
  return h('section', { className: 'dmg-panel', 'data-image-gen': '' },
    h('div', { className: 'dmg-card-title' },
      h('h3', null, t('imageGenTitle')),
      h('button', { type: 'button', className: 'dmg-button', 'data-image-gen-refresh': '', disabled: busy, onClick: () => { void load(true) } }, busy ? t('imageGenDetecting') : t('imageGenRefresh'))),
    h('p', { className: 'dmg-hint' }, t('imageGenHint')),
    // Quiet like the line UI: an older host or a failed read is stated, never announced.
    error ? h('p', { className: 'dmg-hint', 'data-image-gen-error': '' }, `${t('imageGenStatus_error')}：${error}`) : null,
    lines?.length === 0 ? h('p', { className: 'dmg-hint' }, t('imageGenNoLines')) : null,
    lines?.length ? h('div', { className: 'dmg-cards' }, ...lines.map(result => {
      const saved = index.get(result.lineId)
      const name = t('lineIndex', { n: String(saved?.n ?? '?') })
      const baseUrl = saved?.line.baseUrl ?? ''
      const id = result.lineId
      return h('div', { key: id, className: 'dmg-card dmg-image-gen-line', 'data-line': id, 'data-status': result.status },
        h('div', { className: 'dmg-card-title' },
          h('strong', null, name),
          h('span', { className: 'dmg-ig-status', 'data-tone': result.status === 'available' ? 'ok' : result.status === 'error' ? 'error' : 'muted' }, t(`imageGenStatus_${result.status}` as MagpieKey))),
        result.reason ? h('p', { className: 'dmg-hint' }, result.reason) : null,
        result.status === 'available' ? h('div', { className: 'dmg-ig-fields' },
          ...field(`url:${id}`, t('imageGenFieldUrl'), h('code', null, baseUrl), t('imageGenCopyUrl'), () => { void write(`url:${id}`, async () => baseUrl) }),
          ...field(`key:${id}`, t('imageGenFieldKey'), h('span', { className: 'dmg-ig-mask', 'aria-hidden': 'true' }, '••••••••'), t('imageGenCopyKey'), () => { void copyKey(id) }),
          ...(result.models ?? []).flatMap((model, i) => field(`model:${id}:${model.id}`, i === 0 ? t('imageGenFieldModel') : '', h('code', null, model.id), t('imageGenCopyModel'),
            () => { void write(`model:${id}:${model.id}`, async () => model.id) }))) : null)
    })) : null,
    lines?.some(line => line.status === 'available') ? h('p', { className: 'dmg-hint' }, t('imageGenClipboardNote')) : null)
}

/** Copy for one checkbox in the window selection. */
const windowKindLabel = (kind: SidebarWindowKind): string =>
  kind === 'fiveHour' ? t('sidebarWindowFiveHour') : kind === 'weekly' ? t('sidebarWindowWeekly') : t('sidebarWindowMonthly')

/**
 * The sidebar preference: one host-persisted flag. The host is the source of
 * truth; the module store is updated so the already-mounted sidebar card
 * follows the toggle without a reload.
 */
function SidebarUsagePreference({ settings, saving, mutateSettings }: {
  settings: SettingsView; saving: boolean; mutateSettings: SettingsMutation
}) {
  const [failed, setFailed] = useState('')
  const enabled = settings.sidebarUsage === true
  const savedMinutes = settings.sidebarRefreshMinutes ?? DEFAULT_REFRESH_MINUTES
  const savedWindows: SidebarWindowKind[] = normalizeSidebarWindows(settings.sidebarWindows) ?? [...DEFAULT_SIDEBAR_WINDOWS]
  const [draft, setDraft] = useState(String(savedMinutes))
  useEffect(() => { setDraft(String(savedMinutes)) }, [savedMinutes])
  const toggle = async () => {
    setFailed('')
    const next = !enabled
    const result = await mutateSettings({ sidebarUsage: next })
    if (result?.error) { setFailed(result.error); return }
    setSidebarPreference({ usage: result?.view === undefined ? next : result.view.sidebarUsage === true })
  }
  // At least one kind stays selected: unchecking the last one only explains why.
  const toggleKind = async (kind: SidebarWindowKind, checked: boolean) => {
    setFailed('')
    const next = SIDEBAR_WINDOW_KINDS.filter(candidate => candidate === kind ? checked : savedWindows.includes(candidate))
    if (next.length === 0) { setFailed(t('sidebarWindowAtLeastOne')); return }
    if (next.join() === savedWindows.join()) return
    const result = await mutateSettings({ sidebarWindows: next })
    if (result?.error) { setFailed(result.error); return }
    setSidebarPreference({ windows: normalizeSidebarWindows(result?.view?.sidebarWindows) ?? next })
  }
  const commitMinutes = async () => {
    setFailed('')
    const raw = draft.trim()
    if (!/^\d+$/.test(raw)) { setDraft(String(savedMinutes)); return }
    const minutes = Math.min(MAX_REFRESH_MINUTES, Number(raw))
    if (minutes !== savedMinutes) {
      const result = await mutateSettings({ sidebarRefreshMinutes: minutes })
      if (result?.error) { setFailed(result.error); setDraft(String(savedMinutes)); return }
      setSidebarPreference({ refreshMinutes: result?.view === undefined ? minutes : result.view.sidebarRefreshMinutes ?? minutes })
    }
    setDraft(String(minutes))
  }
  return h('section', { className: 'dmg-panel', 'data-sidebar-usage': '' },
    h('h3', null, t('sidebarPanelTitle')),
    h('p', { className: 'dmg-hint' }, t('sidebarToggleHint')),
    h('div', { className: 'dmg-switch-row' },
      h('span', null, t('sidebarToggle')),
      h('button', {
        type: 'button', className: 'dmg-switch', role: 'switch', disabled: saving,
        'aria-checked': enabled, 'aria-label': t('sidebarToggle'), 'data-sidebar-usage-switch': '',
        onClick: () => { void toggle() },
      }, h('i', null)),
    ),
    h('div', { className: 'dmg-field', 'data-sidebar-windows': '' },
      h('span', null, t('sidebarWindowLabel')),
      h('div', { className: 'dmg-check-list' }, ...SIDEBAR_WINDOW_KINDS.map(kind => (
        h('label', { className: 'dmg-check-row', key: kind },
          h('input', {
            type: 'checkbox', 'data-sidebar-window': kind, checked: savedWindows.includes(kind), disabled: saving,
            onChange: (event: { target: { checked: boolean } }) => { void toggleKind(kind, event.target.checked) },
          }),
          h('span', null, windowKindLabel(kind)),
        )
      ))),
    ),
    h('p', { className: 'dmg-hint' }, t('sidebarWindowsHint')),
    h('div', { className: 'dmg-refresh-row' },
      h('span', null, t('sidebarRefreshLabel')),
      h('span', { className: 'dmg-refresh-control' },
        h('input', {
          type: 'number', className: 'dmg-refresh-input', min: 0, max: MAX_REFRESH_MINUTES, step: 1,
          value: draft, disabled: saving, 'data-sidebar-refresh': '', 'aria-label': t('sidebarRefreshLabel'),
          onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
          onBlur: () => { void commitMinutes() },
          onKeyDown: (event: { key: string; currentTarget: { blur(): void } }) => { if (event.key === 'Enter') event.currentTarget.blur() },
        }),
        h('span', { className: 'dmg-refresh-unit' }, t('sidebarRefreshUnit')),
      ),
    ),
    h('p', { className: 'dmg-hint' }, t('sidebarRefreshHint')),
    failed ? h('p', { className: 'dmg-error', role: 'alert' }, failed) : null,
  )
}
