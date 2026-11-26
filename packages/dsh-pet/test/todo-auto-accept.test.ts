/**
 * `locus-dispatch-idle-work`: idle auto-accept of locus todos.
 */
import { describe, expect, it } from 'vitest'
import { createTodoAutoAccepter } from '../src/host/ledger/auto-accept.js'
import { FOLLOW_UP_HEADER, composeFollowUpBody, isFollowUpText } from '../src/host/ledger/dispatch.js'
import type { TodoRecord } from '../src/host/ledger/todo.js'

const W = 'work-1'

function todo(itemId: string, createdAt: number, status: TodoRecord['status'] = 'open', workSessionId = W): TodoRecord {
  return {
    itemId, status, createdAt, workSessionId,
    requestedBy: 'ou_x', statusChangedAt: createdAt,
    endpoint: { chatId: 'oc_1' },
    evidence: { summary: `summary ${itemId}`, detail: '' },
  } as unknown as TodoRecord
}

function world(todos: TodoRecord[], quiet: () => boolean) {
  const accepted: string[] = []
  const logs: string[] = []
  const accepter = createTodoAutoAccepter({
    listTodos: async () => todos,
    isQuiet: () => quiet(),
    accept: async itemId => {
      accepted.push(itemId)
      return { ok: true, record: todos.find(t => t.itemId === itemId)!, dispatch: { outcome: 'dispatched' } }
    },
    log: message => { logs.push(message) },
  })
  return { accepter, accepted, logs }
}

describe('idle auto-accept', () => {
  it('accepts only the oldest open todo of this work session when quiet', async () => {
    const { accepter, accepted } = world([
      todo('t-new', 30), todo('t-done', 5, 'done'), todo('t-old', 10), todo('t-other', 1, 'open', 'work-2'), todo('t-acc', 2, 'accepted'),
    ], () => true)
    expect(await accepter.sweep(W)).toBe('accepted')
    expect(accepted).toEqual(['t-old'])
  })

  it('does nothing while someone is interacting (not quiet)', async () => {
    const { accepter, accepted } = world([todo('t1', 1)], () => false)
    expect(await accepter.sweep(W)).toBe('skipped')
    expect(accepted).toEqual([])
  })

  it('re-checks quiet right before dispatch', async () => {
    let calls = 0
    const { accepter, accepted } = world([todo('t1', 1)], () => ++calls === 1)
    expect(await accepter.sweep(W)).toBe('skipped')
    expect(accepted).toEqual([])
  })

  it('never throws and logs a refusal', async () => {
    const logs: string[] = []
    const accepter = createTodoAutoAccepter({
      listTodos: async () => [todo('t1', 1)],
      isQuiet: () => true,
      accept: async () => ({ ok: false, reason: '目标会话无法恢复' }),
      log: message => { logs.push(message) },
    })
    expect(await accepter.sweep(W)).toBe('skipped')
    expect(logs.join('\n')).toContain('目标会话无法恢复')
    const broken = createTodoAutoAccepter({
      listTodos: async () => { throw new Error('space down') },
      isQuiet: () => true,
      accept: async () => { throw new Error('unreachable') },
      log: message => { logs.push(message) },
    })
    expect(await broken.sweep(W)).toBe('skipped')
  })

  it('serialises concurrent sweeps of the same work session', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const accepted: string[] = []
    const accepter = createTodoAutoAccepter({
      listTodos: async () => { await gate; return [todo('t1', 1)] },
      isQuiet: () => true,
      accept: async itemId => { accepted.push(itemId); return { ok: true, record: todo(itemId, 1), dispatch: { outcome: 'dispatched' } } },
      log: () => {},
    })
    const first = accepter.sweep(W)
    expect(await accepter.sweep(W)).toBe('skipped')
    release()
    expect(await first).toBe('accepted')
    expect(accepted).toEqual(['t1'])
  })
})

describe('follow-up body origin', () => {
  it('auto bodies say they were auto-accepted and keep the shared header', () => {
    const auto = composeFollowUpBody(todo('t1', 1), 'auto')
    const owner = composeFollowUpBody(todo('t1', 1))
    expect(auto.startsWith(`${FOLLOW_UP_HEADER}，由 Pet 在工作会话空闲时自动受理。`)).toBe(true)
    expect(auto).toContain('先在本会话问本机用户')
    expect(owner.startsWith(`${FOLLOW_UP_HEADER}，由所有者发起。`)).toBe(true)
    expect(owner).not.toContain('先在本会话问本机用户')
    expect(isFollowUpText(auto) && isFollowUpText(owner)).toBe(true)
    expect(isFollowUpText('帮我看下这个')).toBe(false)
  })
})
