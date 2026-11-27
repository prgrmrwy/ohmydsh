/**
 * Change `locus-rebind-and-workspace-flag`, defect 1: after `/unbind` the group
 * entry can be bound to ANOTHER work session. Controller half, over the
 * recording fake AND the real v20 repository (the same assertions on both).
 *
 * Field case (2026-11-27): `@bot /unbind` in a group, then the owner wanted
 * to point the group at a different work session and was told to `/bind` the
 * original one. Every other cross-W `/bind` keeps its refusal.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocusController, LocusControllerError } from '../src/host/locus/controller.js'
import type { LocusGroupRowV20 } from '../src/host/locus/contract-v20.js'
import { Topology, closeAllTopologies, type TopologyBackend } from './support/w-topology.js'

let backend: TopologyBackend = 'fake'
const BACKENDS: readonly TopologyBackend[] = ['fake', 'real']
afterEach(closeAllTopologies)

const refusal = (p: Promise<unknown>) => p.then(() => undefined, e => e as LocusControllerError)
const groupOf = (t: Topology, chatId = 'oc_1') => t.repository.getRow({ chatId }) as LocusGroupRowV20

/**
 * W1 is alive (NOT archived). The group body was `/unbind`-ed (stopped, full
 * access before that); one live topic and one stopped topic hang under it.
 */
async function setup(groupState: 'stopped' | 'not-created' = 'stopped') {
  const t = await Topology.open({}, backend)
  await t.seedMain('W1', 'M-old')
  const group = await t.seedGroup('oc_1', 'M-old', 'proj-1', groupState === 'stopped'
    ? { state: 'stopped', stoppedAt: 9, revision: 3, accessMode: 'danger-full-access' }
    : { revision: 3 })
  await t.seedTopic('oc_1', 't1', { revision: 2 })
  await t.seedTopic('oc_1', 't2', { state: 'stopped', stoppedAt: 9, revision: 1 })
  t.calls.length = 0
  return { t, group, controller: new LocusController(t.deps()) }
}

describe.each(BACKENDS)('/unbind 之后换绑 [%s]', which => {
  beforeEach(() => { backend = which })

  it('已停止的群本体 /bind 另一个活 W：原地重建并绑定到新 W，只读、新 sessionId、不继承旧子会话', async () => {
    const { t, group, controller } = await setup()
    const result = await controller.bindEntry({ chatId: 'oc_1', parentSessionId: 'W2' })

    // Moved by the ordinary rebind, then restarted by the ordinary same-W re-enable.
    expect(result).toMatchObject({ rebound: true, reboundCause: 'unbound', reenabled: true })
    const row = groupOf(t)
    expect(t.repository.findMain(row.locusMainSessionId)!.workSessionId).toBe('W2')
    expect(row.workspaceId).toBe('proj-2')
    expect(row.reboundFrom).toBe('W1')
    expect(row).toMatchObject({ state: 'not-created', accessMode: 'read-only', locusId: group.locusId })
    expect(row.stoppedAt).toBeUndefined()
    expect(row.sessionId).not.toBe(group.sessionId)
    expect(row.revision).toBeGreaterThan(group.revision)
    // The new M and its space are the same ones an ordinary rebind builds.
    expect(t.created.map(c => c.kind)).toEqual(['locus-main'])
    expect(t.calls.filter(c => c.startsWith('begin'))).toEqual(['begin:rebind'])
    // The old pairing is untouched: only the chat moved.
    expect(t.repository.findMain('M-old')!.status).toBe('active')
    expect(t.released).toEqual([])
  })

  it('同群话题随整群换绑：活的话题重置为 not-created，停止的话题保持 stopped；回执能数出被重置的话题', async () => {
    const { t, controller } = await setup()
    const before = t.repository.getRow({ chatId: 'oc_1', threadId: 't1' })!
    const result = await controller.bindEntry({ chatId: 'oc_1', parentSessionId: 'W2' })
    const t1 = t.repository.getRow({ chatId: 'oc_1', threadId: 't1' })!
    expect(t1).toMatchObject({ state: 'not-created', accessMode: 'read-only' })
    expect(t1.sessionId).not.toBe(before.sessionId)
    expect(t.repository.getRow({ chatId: 'oc_1', threadId: 't2' })!.state).toBe('stopped')
    expect(result.reboundResetTopics).toBe(1)
  })

  it('目标 W 已有 active M 时复用它，不新建', async () => {
    const { t, controller } = await setup()
    await t.seedMain('W2', 'M-w2')
    await controller.bindEntry({ chatId: 'oc_1', parentSessionId: 'W2' })
    expect(t.created).toEqual([])
    expect(groupOf(t).locusMainSessionId).toBe('M-w2')
  })

  it('已停止的群本体 /bind 同一个 W：只重启，不换绑（原行为不变）', async () => {
    const { t, group, controller } = await setup()
    const result = await controller.bindEntry({ chatId: 'oc_1', parentSessionId: 'W1' })
    expect(result).toMatchObject({ reenabled: true })
    expect(result.rebound).toBeUndefined()
    const row = groupOf(t)
    expect(row.locusMainSessionId).toBe('M-old')
    expect(row.reboundFrom).toBeUndefined()
    expect(row.state).toBe('not-created')
    expect(row.sessionId).not.toBe(group.sessionId)
    expect(t.calls.filter(c => c.startsWith('begin'))).toEqual([])
  })

  describe('仍然拒绝的跨 W /bind（fail closed，不触碰任何东西）', () => {
    const untouched = async (t: Topology, before: unknown[]) => {
      expect(t.rows()).toEqual(before)
      expect(t.created).toEqual([])
      expect(t.calls.filter(c => c.startsWith('begin'))).toEqual([])
    }

    it('active 的群行 /bind 另一个活 W：EXPLICIT_PARENT_CONFLICT，且不解析目标会话', async () => {
      const { t, controller } = await setup('not-created')
      const before = t.rows()
      const e = await refusal(controller.bindEntry({ chatId: 'oc_1', parentSessionId: 'W2' }))
      expect(e?.code).toBe('EXPLICIT_PARENT_CONFLICT')
      expect(t.resolved).not.toContain('W2')
      await untouched(t, before)
    })

    it('群行已停止，但 /bind 发在话题里：话题不能带动整群换绑', async () => {
      const { t, controller } = await setup()
      const before = t.rows()
      for (const threadId of ['t1', 't2']) {
        const e = await refusal(controller.bindEntry({ chatId: 'oc_1', threadId, parentSessionId: 'W2' }))
        expect(e?.code).toBe('EXPLICIT_PARENT_CONFLICT')
      }
      await untouched(t, before)
    })

    it('停止的是话题而群行 active：话题 /bind 另一个 W 仍被拒', async () => {
      const { t, controller } = await setup('not-created')
      const before = t.rows()
      const e = await refusal(controller.bindEntry({ chatId: 'oc_1', threadId: 't2', parentSessionId: 'W2' }))
      expect(e?.code).toBe('EXPLICIT_PARENT_CONFLICT')
      await untouched(t, before)
    })

    it('整群有处理中的投递（哪怕在话题上）：LOCUS_BUSY，群行保持 stopped', async () => {
      const { t, controller } = await setup()
      await t.setCurrent('oc_1', 't1')
      const before = t.rows()
      const e = await refusal(controller.bindEntry({ chatId: 'oc_1', parentSessionId: 'W2' }))
      expect(e?.code).toBe('LOCUS_BUSY')
      expect(t.rows()).toEqual(before)
      expect(groupOf(t).state).toBe('stopped')
    })

    it.each([
      ['子会话', 'PARENT_NOT_ALLOWED', (t: Topology) => t.addSession({ id: 'child-1', workspaceId: 'proj-2', title: 'c', parentSessionId: 'W2' }), 'child-1'],
      ['不存在的会话', 'PARENT_NOT_FOUND', () => undefined, 'nope'],
      ['已归档的会话', 'PARENT_NOT_FOUND', (t: Topology) => { t.archived.add('W2') }, 'W2'],
      ['locus 主会话', 'PARENT_NOT_ALLOWED', () => undefined, 'M-old'],
    ] as const)('目标是%s：与普通 /bind 同一拒绝，群行保持 stopped', async (_name, code, prepare, target) => {
      const { t, controller } = await setup()
      prepare(t)
      const before = t.rows()
      const e = await refusal(controller.bindEntry({ chatId: 'oc_1', parentSessionId: target }))
      expect(e?.code).toBe(code)
      await untouched(t, before)
    })
  })

  it('换绑与重启之间失败：群行停在新 W 的 stopped（fail closed），重发同一 /bind 即同 W 重启', async () => {
    const { t, controller } = await setup()
    const repo = t.repository as unknown as { reenableRow: (...args: never[]) => Promise<unknown> }
    repo.reenableRow = async () => { throw new Error('injected failure after the rebind committed') }
    await expect(controller.bindEntry({ chatId: 'oc_1', parentSessionId: 'W2' })).rejects.toThrow('injected failure')
    const stuck = groupOf(t)
    expect(t.repository.findMain(stuck.locusMainSessionId)!.workSessionId).toBe('W2')
    expect(stuck.state).toBe('stopped')

    delete (repo as { reenableRow?: unknown }).reenableRow
    const retry = await controller.bindEntry({ chatId: 'oc_1', parentSessionId: 'W2' })
    expect(retry).toMatchObject({ reenabled: true })
    expect(groupOf(t)).toMatchObject({ state: 'not-created', accessMode: 'read-only' })
    expect(t.created.map(c => c.kind)).toEqual(['locus-main'])
  })

  it('管理面改绑（rebindChat）仍然要求原 W 已归档', async () => {
    const { t, group, controller } = await setup()
    const e = await refusal(controller.rebindChat({ chatId: 'oc_1', workSessionId: 'W2', expectedLocusId: group.locusId, expectedRevision: group.revision }))
    expect(e?.code).toBe('INVALID_REQUEST')
    expect(groupOf(t).state).toBe('stopped')
  })
})

describe('既有行为：原 W 已归档时的入口内改绑不变', () => {
  beforeEach(() => { backend = 'fake' })

  it('归档且群行 active：整群改绑并标记 archived 原因', async () => {
    const t = await Topology.open({ archived: ['W1'] }, backend)
    await t.seedMain('W1', 'M-old')
    await t.seedGroup('oc_1', 'M-old', 'proj-1', { revision: 3 })
    const result = await new LocusController(t.deps()).bindEntry({ chatId: 'oc_1', parentSessionId: 'W2' })
    expect(result).toMatchObject({ rebound: true, reboundCause: 'archived' })
    expect(groupOf(t).reboundFrom).toBe('W1')
  })
})

/**
 * Owner decision 2026-11-27: `-w <workspace>` on a STOPPED group body starts the
 * entry again in that workspace, like `-w` on an unbound entry. The controller
 * half: `ensureEntry({ fromStopped, workspaceId })`, fake and real v20 alike.
 */
describe.each(BACKENDS)('已停止群本体上的 -w [%s]', which => {
  beforeEach(() => { backend = which })
  const start = (c: LocusController, workspaceId: string, extra: { threadId?: string } = {}) =>
    c.ensureEntry({ chatId: 'oc_1', workspaceId, fromStopped: true, chatName: '项目群', ...extra })
  const workOf = (t: Topology) => t.repository.findMain(groupOf(t).locusMainSessionId)!.workSessionId

  it('指向另一个工作区：新建 W、整群换绑并同 W 重新启用；只读、新 sessionId、reboundFrom 为原 W', async () => {
    const { t, group, controller } = await setup()
    const ensured = await start(controller, 'proj-3')

    expect(ensured).toMatchObject({ restarted: 'rebound' })
    const row = groupOf(t)
    expect(ensured.locus.locusId).toBe(group.locusId)
    expect(ensured.locus.state).toBe('not-created')
    expect(row).toMatchObject({ state: 'not-created', accessMode: 'read-only', locusId: group.locusId, workspaceId: 'proj-3', reboundFrom: 'W1' })
    expect(row.stoppedAt).toBeUndefined()
    expect(row.sessionId).not.toBe(group.sessionId)
    // The new W is the one the unbound `-w` path builds: in the selected workspace, with its own M.
    expect(t.created.map(c => c.kind)).toEqual(['work', 'locus-main'])
    expect(workOf(t)).toBe(t.created[0]!.id)
    expect(t.repository.findMain('M-old')!.status).toBe('active')
    expect(t.released).toEqual([])
    // Rebind + same-W re-enable: no second state machine, one provisioning operation.
    expect(t.calls.filter(c => c.startsWith('begin'))).toEqual(['begin:rebind'])
    // (the real-repository wrapper records `rebindChat` only; `reenableRow` is proven by the end state above)
    expect(t.calls.filter(c => c === 'rebindChat' || c === 'reenableRow')).toEqual(which === 'fake' ? ['rebindChat', 'reenableRow'] : ['rebindChat'])
  })

  it('同群话题随整群重置：活的话题回到 not-created，停止的话题保持 stopped', async () => {
    const { t, controller } = await setup()
    const before = t.repository.getRow({ chatId: 'oc_1', threadId: 't1' })!
    await start(controller, 'proj-3')
    const t1 = t.repository.getRow({ chatId: 'oc_1', threadId: 't1' })!
    expect(t1).toMatchObject({ state: 'not-created', accessMode: 'read-only' })
    expect(t1.sessionId).not.toBe(before.sessionId)
    expect(t.repository.getRow({ chatId: 'oc_1', threadId: 't2' })!.state).toBe('stopped')
  })

  it('指向原 W 所在的工作区：恢复原 W（不新建 W/M），与对同一会话 /bind 即恢复对称', async () => {
    const { t, group, controller } = await setup()
    const ensured = await start(controller, 'proj-1')
    expect(ensured).toMatchObject({ restarted: 'restored' })
    const row = groupOf(t)
    expect(workOf(t)).toBe('W1')
    expect(row.locusMainSessionId).toBe('M-old')
    expect(row.reboundFrom).toBeUndefined()
    expect(row).toMatchObject({ state: 'not-created', accessMode: 'read-only' })
    expect(row.sessionId).not.toBe(group.sessionId)
    expect(t.created).toEqual([])
    expect(t.calls.filter(c => c.startsWith('begin'))).toEqual([])
  })

  it('指向原 W 所在的工作区、但原 W 已归档：无法恢复，在该工作区新建 W', async () => {
    const { t, controller } = await setup()
    t.archived.add('W1')
    const ensured = await start(controller, 'proj-1')
    expect(ensured).toMatchObject({ restarted: 'rebound' })
    expect(workOf(t)).toBe(t.created[0]!.id)
    expect(groupOf(t)).toMatchObject({ state: 'not-created', workspaceId: 'proj-1', reboundFrom: 'W1' })
  })

  it('原 W 当前读不出来（不是已归档）：拒绝，不新建，群行保持 stopped', async () => {
    const { t, controller } = await setup()
    const deps = t.deps()
    const flaky = new LocusController({
      ...deps,
      dsh: { ...deps.dsh, resolveSession: async id => { if (id === 'W1') throw new Error('registry down'); return deps.dsh.resolveSession(id) } },
    })
    const before = t.rows()
    const e = await refusal(start(flaky, 'proj-1'))
    expect(e?.code).toBe('PARENT_NOT_FOUND')
    expect(t.rows()).toEqual(before)
    expect(t.created).toEqual([])
  })

  describe('仍然拒绝，群行保持 stopped、不创建任何东西', () => {
    const untouched = (t: Topology, before: unknown[]) => {
      expect(t.rows()).toEqual(before)
      expect(t.created).toEqual([])
      expect(t.released).toEqual([])
    }

    it('发在话题里（话题行活或已停止）：话题不能带动整群换工作区', async () => {
      const { t, controller } = await setup()
      const before = t.rows()
      for (const threadId of ['t1', 't2']) {
        const e = await refusal(start(controller, 'proj-3', { threadId }))
        expect(e?.code).toBe('WORKSPACE_CONFLICT')
      }
      untouched(t, before)
    })

    it('群行仍在服务（只是某个话题停了）：-w 指向别的工作区仍是 WORKSPACE_CONFLICT，不改绑', async () => {
      const { t, controller } = await setup('not-created')
      const before = t.rows()
      const e = await refusal(start(controller, 'proj-3'))
      expect(e?.code).toBe('WORKSPACE_CONFLICT')
      untouched(t, before)
    })

    it('整群有处理中的投递（哪怕在话题上）：LOCUS_BUSY，回执说明入口仍停止；W 在检查之后才新建，所以没有孤儿', async () => {
      const { t, controller } = await setup()
      await t.setCurrent('oc_1', 't1')
      const before = t.rows()
      const e = await refusal(start(controller, 'proj-3'))
      expect(e?.code).toBe('LOCUS_BUSY')
      expect(e?.message).toContain('仍处于已停止')
      untouched(t, before)
      expect(t.calls.filter(c => c.startsWith('begin'))).toEqual([])
    })

    it('工作区已不可用（id 解析不出来）：拒绝，不留 W/M，操作记录已回收', async () => {
      const { t, controller } = await setup()
      const before = t.rows()
      const e = await refusal(start(controller, 'proj-gone'))
      expect(e?.code).toBe('DEFAULT_WORKSPACE_UNAVAILABLE')
      expect(e?.message).toContain('仍处于已停止')
      untouched(t, before)
      expect(t.opStates().every(state => state !== 'begun' && state !== 'provisioning')).toBe(true)
    })

    it('没带工作区：INVALID_REQUEST', async () => {
      const { t, controller } = await setup()
      const before = t.rows()
      const e = await refusal(controller.ensureEntry({ chatId: 'oc_1', fromStopped: true }))
      expect(e?.code).toBe('INVALID_REQUEST')
      untouched(t, before)
    })
  })

  it('换绑已提交、重新启用失败：群行停在新 W 的 stopped（fail closed）；同一条 -w 再发即恢复这个 W，不再新建', async () => {
    const { t, controller } = await setup()
    const repo = t.repository as unknown as { reenableRow: (...args: never[]) => Promise<unknown> }
    repo.reenableRow = async () => { throw new Error('injected failure after the rebind committed') }
    await expect(start(controller, 'proj-3')).rejects.toThrow('injected failure')
    const stuck = groupOf(t)
    expect(stuck.state).toBe('stopped')
    const newWork = workOf(t)
    expect(newWork).toBe(t.created[0]!.id)

    delete (repo as { reenableRow?: unknown }).reenableRow
    const retry = await start(controller, 'proj-3')
    expect(retry).toMatchObject({ restarted: 'restored' })
    expect(groupOf(t)).toMatchObject({ state: 'not-created', accessMode: 'read-only' })
    expect(workOf(t)).toBe(newWork)
    expect(t.created.map(c => c.kind)).toEqual(['work', 'locus-main'])
  })

  it('换绑提交前失败：新建的 W/M/空间被回收，群行仍是原 W 的 stopped；同一条 -w 再发收敛为恰好一个新 W', async () => {
    const { t, controller } = await setup()
    const repo = t.repository as unknown as { rebindChat: (...args: never[]) => Promise<unknown> }
    const original = repo.rebindChat
    repo.rebindChat = async () => { throw new Error('injected failure before the rebind commit') }
    await expect(start(controller, 'proj-3')).rejects.toMatchObject({ code: 'PROVISIONING_FAILED', message: expect.stringContaining('仍处于已停止') })
    expect(groupOf(t)).toMatchObject({ state: 'stopped', locusMainSessionId: 'M-old' })
    const orphanWork = t.created.find(c => c.kind === 'work')!.id
    const orphanMain = t.created.find(c => c.kind === 'locus-main')!.id
    expect(t.released).toEqual(expect.arrayContaining([orphanWork, orphanMain]))
    expect(t.spacesReleased).toContain(orphanMain)

    repo.rebindChat = original
    t.calls.length = 0
    const retry = await start(controller, 'proj-3')
    expect(retry).toMatchObject({ restarted: 'rebound' })
    expect(workOf(t)).not.toBe(orphanWork)
    expect(groupOf(t)).toMatchObject({ state: 'not-created', accessMode: 'read-only' })
  })
})
