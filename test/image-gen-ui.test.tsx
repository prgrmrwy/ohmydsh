// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MagpieSettings } from '../src/client/SettingsPage.js'
import { fakeApi, flush, ok, settingsView } from './client-support/fake-api.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
let clipboard: string[]
let writeText: ReturnType<typeof vi.fn>
beforeEach(() => {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  clipboard = []
  writeText = vi.fn(async (text: string) => { clipboard.push(text) })
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const lines = [
  settingsView().lines[0],
  { id: '9f0e7d6c', baseUrl: 'https://magpie.example/v1', accessMode: 'cloudflare', complete: true, key: { configured: true, writable: true } },
]
const SECRET = 'mk-test-123'

async function render() {
  const fake = fakeApi({
    'GET settings': () => ok(settingsView({ lines })),
    'GET cards': () => ok({ status: 'ok', cards: [] }),
    'GET image-lines': () => ok({ lines: [
      { lineId: 'a1b2c3d4', status: 'available', models: [{ id: 'codex/gpt-image-2', edit: false }] },
      { lineId: '9f0e7d6c', status: 'access' },
    ] }),
    'POST image-lines': () => ok({ lines: [] }),
    'POST line-key': () => ok({ key: SECRET }),
  })
  await act(async () => root.render(h(MagpieSettings, { api: fake.api })))
  await flush()
  return fake
}
const row = (id: string) => host.querySelector(`[data-image-gen] [data-line="${id}"]`) as HTMLElement
const click = async (selector: string) => { await act(async () => { (host.querySelector(selector) as HTMLButtonElement).click() }); await flush() }

test('spec Scenario "可生图线路的复制入口"', async () => {
  await render()
  expect(row('a1b2c3d4').querySelectorAll('[data-copy]')).toHaveLength(3)
  expect(row('a1b2c3d4').textContent).toContain('codex/gpt-image-2')
  expect(row('9f0e7d6c').querySelectorAll('button')).toHaveLength(0)
  expect(row('9f0e7d6c').textContent).toContain('第三方客户端无法直接使用')
})

test('spec Scenario "复制 Base URL 不经过 host" and model id', async () => {
  const fake = await render()
  const before = fake.calls.length
  await click('[data-copy="url:a1b2c3d4"]')
  await click('[data-copy="model:a1b2c3d4:codex/gpt-image-2"]')
  expect(clipboard).toEqual(['http://gateway.test/v1', 'codex/gpt-image-2'])
  expect(fake.calls.length).toBe(before)
})

test('copy key writes the clipboard and never the DOM', async () => {
  const fake = await render()
  await click('[data-copy="key:a1b2c3d4"]')
  expect(fake.calls.filter(call => call.path === 'line-key')).toEqual([{ method: 'POST', path: 'line-key', body: { lineId: 'a1b2c3d4' } }])
  expect(clipboard).toEqual([SECRET])
  expect(host.innerHTML).not.toContain(SECRET)
  expect(row('a1b2c3d4').textContent).toContain('已复制')
})

test('a failed clipboard write says so and does not show the key', async () => {
  writeText.mockRejectedValueOnce(new Error('denied'))
  await render()
  await click('[data-copy="key:a1b2c3d4"]')
  expect(row('a1b2c3d4').textContent).toContain('复制失败')
  expect(host.innerHTML).not.toContain(SECRET)
})

test('refresh asks the host to detect again', async () => {
  const fake = await render()
  await click('[data-image-gen] > button')
  expect(fake.calls.at(-1)).toEqual({ method: 'POST', path: 'image-lines', body: { refresh: true } })
})
