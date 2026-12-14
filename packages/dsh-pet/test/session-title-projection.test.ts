import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageSqlite from '@deepseek-ai/dsh-storage-sqlite'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore, { Session } from '@deepseek-ai/dsh-session-store'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionData from '@deepseek-ai/dsh-session-data-persisted'
import Projections from '@deepseek-ai/dsh-session-projection'
import Cache, { projectionCacheDomainSpec } from '@deepseek-ai/dsh-session-projection-cache'
import Query from '@deepseek-ai/dsh-session-query'
import { titleProjectionDefinition } from '@deepseek-ai/dsh-session-title'
import { expect, it, vi } from 'vitest'
import { createLocusSessionDescriber } from '../src/host/locus/management.js'
import { loadPetHost, type LoadedHost } from './support/pet-host-fixture.js'

// Capture the describer that Pet actually wires, before owner routing or Lark
// metadata can contribute unrelated reads to the counters.
vi.mock(import('../src/host/locus/management.js'), async importOriginal => {
  const actual = await importOriginal()
  return { ...actual, createLocusSessionDescriber: vi.fn(actual.createLocusSessionDescriber) }
})

async function compose(ctx: Context, root: string) {
  await ctx.plugin(Storage)
  await ctx.plugin(StorageSqlite, { path: join(root, 'checkpoints.sqlite') })
  await ctx.plugin(StorageDomain, { backend: 'sqlite' })
  await ctx.plugin(SessionStore)
  await ctx.plugin(Persistence, { root: join(root, 'logs'), compression: 'zstd' })
  await ctx.plugin(SessionData)
  await ctx.plugin(Projections)
  await ctx.sessionProjections.register(titleProjectionDefinition)
}

it('uses only the title checkpoint for cold sessions and ignores invalid rows after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pet-title-projection-'))
  const writer = new Context()
  const reader = new Context()
  let pet: LoadedHost | undefined
  try {
    await compose(writer, root)
    const cacheDomain = await writer.storageDomain.open(projectionCacheDomainSpec)
    const cases = [
      { kind: 'current', cachedTitle: 'Current title', formatOffset: 0, createdAtOffset: 0 },
      { kind: 'previous', cachedTitle: 'Previous title', formatOffset: -1, createdAtOffset: 0 },
      { kind: 'untitled', cachedTitle: null, formatOffset: 0, createdAtOffset: 0 },
      { kind: 'replaced', cachedTitle: 'Stale title', formatOffset: 0, createdAtOffset: 1 },
      { kind: 'future', cachedTitle: 'Future title', formatOffset: 1, createdAtOffset: 0 },
    ] as const
    for (const item of cases) {
      const data = await writer.sessionData.create(SessionId(`session-${item.kind}`), { cwd: root })
      try {
        const session = Session.fromData(data, { mode: 'create' })
        if (item.cachedTitle !== null) {
          session.append('session/title', {
            title: ['replaced', 'future'].includes(item.kind) ? 'Durable title' : item.cachedTitle,
            messageSeqs: [], source: { kind: 'user' },
          })
        }
        const row = session.readonlyView().getStates().meta.title!
        await data.flush()
        // With no events, the storage barrier materializes the JSONL header.
        if (item.cachedTitle === null) await writer.sessionPersistence.flush()
        await cacheDomain.table('sessions').put(session.id, {
          identity: {
            formatVersion: session.header.version + item.formatOffset,
            createdAt: session.header.createdAt + item.createdAtOffset,
            cwd: root,
          },
          rows: { title: { ver: row.stateVersion!, seq: row.seq, val: item.cachedTitle } },
        })
      } finally {
        await data.close()
      }
    }
    await cacheDomain.close()
    await writer.fiber.dispose()

    await compose(reader, root)
    await reader.plugin(Cache, { writeEveryEvents: 100, writeIntervalMs: 60_000 })
    await reader.plugin(Query)
    const decode = vi.spyOn(Persistence.JsonlSessionPersistence.prototype as unknown as {
      decodeStoredLog: (...args: unknown[]) => Promise<unknown>
    }, 'decodeStoredLog')
    const inspect = vi.fn(reader.sessionQuery.observeSession.bind(reader.sessionQuery))
    const resume = vi.fn()
    const projections = vi.spyOn(Projections.prototype, 'getProjectionsFromCache')
    pet = await loadPetHost([], join(root, 'pet-home'), undefined, async ctx => {
      ctx.provide('sessionPersistence', reader.sessionPersistence)
      ctx.provide('sessionProjectionCache', {
        checkpointRowsForHeader: reader.sessionProjectionCache.checkpointRowsForHeader.bind(reader.sessionProjectionCache),
      })
      await ctx.sessionProjections.register(titleProjectionDefinition)
      ctx.provide('sessionQuery', { observeSession: inspect })
      ctx.agents.resume = resume
    })
    const describe = vi.mocked(createLocusSessionDescriber).mock.results[0]?.value
    expect(typeof describe).toBe('function')

    for (const item of cases.slice(0, 3)) {
      const id = SessionId(`session-${item.kind}`)
      projections.mockClear()
      expect(await describe(id)).toEqual({
        availability: 'available', executionRoot: root,
        ...(item.cachedTitle === null ? {} : { title: item.cachedTitle }),
      })
      const header = expect.objectContaining({ id })
      expect(projections.mock.calls).toEqual([[header, ['title'], { acceptLowerFormatVersion: true }]])
    }
    expect(inspect).not.toHaveBeenCalled()
    expect(decode).not.toHaveBeenCalled()

    for (const item of cases.slice(3)) {
      expect(await describe(`session-${item.kind}`)).toEqual({
        availability: 'available', executionRoot: root, title: 'Durable title',
      })
    }
    expect(inspect.mock.calls).toEqual([
      ['session-replaced', { projectionMode: 'none' }],
      ['session-future', { projectionMode: 'none' }],
    ])
    expect(decode).toHaveBeenCalledTimes(2)
    expect(resume).not.toHaveBeenCalled()
    expect(reader.sessions.list()).toEqual([])
  } finally {
    vi.restoreAllMocks()
    await pet?.close()
    await reader.fiber.dispose()
    await writer.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
