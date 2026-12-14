import { symbols, type Context } from '@deepseek-ai/cordis'
import type { JsonlSessionPersistence } from '@deepseek-ai/dsh-session-persistence-jsonl'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { EvalLedger } from './ledger.js'
import type { CollectedSession } from './collection.js'
import { AUDITED_HOST_JSONL_VERSIONS, locateRegisteredArtifact, type EvidenceBackend } from './artifact-location.js'
import { storedEvidenceReader } from './storage-reader.js'

const JSONL_PACKAGE = '@deepseek-ai/dsh-session-persistence-jsonl'

export interface HostEvidenceBackend extends EvidenceBackend {
  instance: JsonlSessionPersistence
}

function originalPersistence(ctx: Context) {
  const service = ctx.get('sessionPersistence')
  return service && ((service as typeof service & { [key: symbol]: typeof service })[symbols.original] ?? service)
}

function backendConfig(instance: JsonlSessionPersistence) {
  const { root, compression = 'zstd' } = instance.config
  if (typeof root !== 'string' || !root || (compression !== 'zstd' && compression !== 'none')) throw new Error('Actual evidence backend configuration mismatch')
  return { root: resolve(root), compression }
}

/** Bind the backend to the constructor exported by the installed provider and that provider's manifest. */
export async function inspectHostEvidenceBackend(ctx: Context): Promise<HostEvidenceBackend> {
  const instance = originalPersistence(ctx)
  if (!instance || SESSION_FORMAT_VERSION !== 4) throw new Error('Actual evidence backend mismatch')
  // Resolve from the service owner's loader scope when it was mounted by the Host.
  const owner = (instance as unknown as { ctx?: { baseUrl?: string } }).ctx
  const require = createRequire(owner?.baseUrl ?? import.meta.url)
  const manifestPath = require.resolve(`${JSONL_PACKAGE}/package.json`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name?: string; version?: string; main?: string }
  if (manifest.name !== JSONL_PACKAGE || !manifest.version || !AUDITED_HOST_JSONL_VERSIONS.has(manifest.version) || typeof manifest.main !== 'string') throw new Error('Actual evidence backend mismatch')
  const entry = realpathSync(require.resolve(JSONL_PACKAGE))
  if (entry !== realpathSync(resolve(dirname(manifestPath), manifest.main))) throw new Error('Actual evidence backend mismatch')
  const module = await import(/* @vite-ignore */ pathToFileURL(entry).href) as typeof import('@deepseek-ai/dsh-session-persistence-jsonl')
  if (typeof module.JsonlSessionPersistence !== 'function' || Object.getPrototypeOf(instance) !== module.JsonlSessionPersistence.prototype
    || originalPersistence(ctx) !== instance) throw new Error('Actual evidence backend mismatch')
  return { instance: instance as JsonlSessionPersistence, name: 'session-persistence-jsonl', version: manifest.version, ...backendConfig(instance as JsonlSessionPersistence) }
}

/** Backend identity and config are trusted Host inputs, never eval RPC payloads. */
export function createHostEvidenceReader(ctx: Context, ledger: EvalLedger, backend: HostEvidenceBackend): (id: string) => Promise<CollectedSession> {
  return storedEvidenceReader(async id => {
    if (!ledger.read().some(entry => entry.kind !== 'job' && entry.id === id)) throw new Error('Refusing unregistered evidence identity')
    const persistence = ctx.get('sessionPersistence')
    const requireCurrentBackend = () => {
      if (!persistence || originalPersistence(ctx) !== backend.instance) throw new Error('Actual evidence backend mismatch')
      const { root, compression } = backendConfig(backend.instance)
      if (root !== backend.root || compression !== backend.compression) throw new Error('Actual evidence backend configuration mismatch')
    }
    requireCurrentBackend()
    const sessions = ctx.get('sessions')
    const live = sessions?.get(SessionId(id))
    if (live && !await sessions!.flush(live)) throw new Error('Registered evidence has no durable checkpoint listener')
    requireCurrentBackend()
    const snapshot = await persistence!.stat(SessionId(id))
    requireCurrentBackend()
    if (!snapshot || snapshot.header.id !== id || !snapshot.header.cwd || snapshot.formatStatus !== 'current'
      || snapshot.header.version !== SESSION_FORMAT_VERSION || snapshot.location?.kind !== 'jsonl' || snapshot.sizeBytes === undefined) throw new Error('Registered persisted metadata unavailable')
    const artifact = locateRegisteredArtifact(backend, { id, cwd: snapshot.header.cwd })
    const directory = dirname(artifact.path)
    if (snapshot.location.path !== artifact.path || realpathSync(directory) !== join(realpathSync(backend.root), relative(backend.root, directory))) throw new Error('Invalid evidence artifact')
    return { ...artifact, cwd: snapshot.header.cwd, sizeBytes: snapshot.sizeBytes }
  })
}
