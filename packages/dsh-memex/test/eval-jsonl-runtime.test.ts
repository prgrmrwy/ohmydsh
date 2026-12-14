import { Context } from '@deepseek-ai/cordis'
import * as JsonlPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import { linkSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { locateRegisteredArtifact } from '../src/eval/artifact-location.js'
import { createHostEvidenceReader, inspectHostEvidenceBackend } from '../src/eval/host-reader.js'
import { EvalLedger } from '../src/eval/ledger.js'
import { expectedDshVersion } from './host-runtime.js'

it.each(['zstd', 'none'] as const)('reads official %s bytes using the actual backend release and its selected physical generation', async compression => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'eval-real-jsonl-'))
  const ctx = new Context()
  try {
    await ctx.plugin(JsonlPersistence, { root, compression })
    expect(ctx.sessionPersistence.name).toBe('sessionPersistence')
    const backend = await inspectHostEvidenceBackend(ctx)
    expect(backend).toMatchObject({ name: 'session-persistence-jsonl', version: expectedDshVersion(), root, compression })
    const ledger = new EvalLedger(root)
    const id = SessionId(ledger.reserve('round-fictional', 'know', 'mem'))
    const cwd = '/fictional/eval space/repo'
    const handle = await ctx.sessionPersistence.create({ id, version: SESSION_FORMAT_VERSION, createdAt: 1, cwd, isSeeded: false, delegationDepth: 0 })
    try {
      await handle.append([{ type: 'session/end-seed', seq: 0, time: 1, data: {} }])
      await handle.flush()
      const artifact = locateRegisteredArtifact(backend, { id, cwd })
      const snapshot = (await ctx.sessionPersistence.stat(id))!
      expect(snapshot).toMatchObject({ formatStatus: 'current', location: { kind: 'jsonl', path: artifact.path } })
      const bytes = readFileSync(artifact.path)
      const hostRead = createHostEvidenceReader(ctx, ledger, backend)
      await expect(hostRead(id)).resolves.toMatchObject({ id, inheritedEventCount: 0, events: [{ type: 'session/end-seed', seq: 0 }] })
      await expect(hostRead('session-daily')).rejects.toThrow(/unregistered/)
      const stat = vi.spyOn(ctx.sessionPersistence, 'stat')
      try {
        stat.mockResolvedValue({ ...snapshot, location: { ...snapshot.location!, path: join(root, 'other-session') } })
        await expect(hostRead(id)).rejects.toThrow(/Invalid evidence artifact/)
        stat.mockResolvedValue({ ...snapshot, formatStatus: 'migration-required' })
        await expect(hostRead(id)).rejects.toThrow(/persisted metadata unavailable/)
      } finally { stat.mockRestore() }
      linkSync(artifact.path, join(root, 'artifact-hardlink'))
      await expect(hostRead(id)).rejects.toThrow(/Invalid evidence artifact/)
      expect(readFileSync(artifact.path)).toEqual(bytes)
    } finally { await handle.close() }
  } finally { await ctx.fiber.dispose() }
})
