import { expect, it, vi } from 'vitest'
import { createHostEvidenceReader, inspectHostEvidenceBackend } from '../src/eval/host-reader.js'

const ledger = { read: () => [{ kind: 'reserved', id: 'session-test' }] }

it('refuses a backend replacement or a changed root or encoding before stat', async () => {
  const stat = vi.fn()
  const config = { root: '/actual', compression: 'zstd' }
  const instance = { config, stat }
  let current = instance
  const ctx = { get: () => current }
  const read = createHostEvidenceReader(ctx as never, ledger as never, { instance: instance as never, name: 'session-persistence-jsonl', version: '0.3.0-rc.1', ...config })
  current = { ...instance }
  await expect(read('session-test')).rejects.toThrow(/backend mismatch/)
  current = instance
  config.root = '/other'
  await expect(read('session-test')).rejects.toThrow(/backend configuration/)
  config.root = '/actual'
  config.compression = 'none'
  await expect(read('session-test')).rejects.toThrow(/backend configuration/)
  expect(stat).not.toHaveBeenCalled()
})

it.each(['sessionPersistence', 'session-persistence-jsonl', 'sqlite'])('refuses a lookalike backend named %s without observing any session', async name => {
  const stat = vi.fn()
  const ctx = { get: () => ({ name, config: { root: '/actual', compression: 'zstd' }, stat }) }
  await expect(inspectHostEvidenceBackend(ctx as never)).rejects.toThrow(/backend mismatch/)
  const read = createHostEvidenceReader(ctx as never, ledger as never, { instance: {} as never, name: 'session-persistence-jsonl', version: '0.3.0-rc.1', root: '/state', compression: 'zstd' })
  await expect(read('session-daily')).rejects.toThrow(/unregistered/)
  expect(stat).not.toHaveBeenCalled()
})
