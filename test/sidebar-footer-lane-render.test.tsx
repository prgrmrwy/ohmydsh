// @vitest-environment jsdom
// Component-level coverage for the footer-lane form switch (#15): the pure
// `cardFormFor` / `measureFooterSeat` cases live in sidebar-footer-form.test.ts;
// this file mounts the real SidebarUsage inside a host-like footer row.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SidebarUsage } from '../src/client/SidebarUsage.js'
import { resetSidebarCardsCache } from '../src/client/sidebar-api.js'
import { resetSidebarPreference } from '../src/client/sidebar-preference.js'
import { fakeApi, flush, ok, settingsView } from './client-support/fake-api.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let row: HTMLElement
let slot: HTMLElement
beforeEach(() => {
  // Host footer: one flex row; each plugin's slot outlet is a display:contents shell.
  row = document.createElement('div')
  row.style.display = 'flex'
  row.style.flexDirection = 'row'
  row.style.flexWrap = 'nowrap'
  slot = document.createElement('div')
  slot.style.display = 'contents'
  row.append(slot)
  document.body.append(row)
  root = createRoot(slot)
  resetSidebarPreference(); resetSidebarCardsCache()
})
afterEach(async () => {
  await act(async () => root.unmount())
  row.remove()
  resetSidebarPreference(); resetSidebarCardsCache()
  for (const node of document.querySelectorAll('[data-dmg-sidebar-popover]')) node.remove()
})

/** A neighbouring plugin button with a real (non-zero) box; jsdom lays out nothing by itself. */
function neighbour(): HTMLElement {
  const peer = document.createElement('button')
  peer.getBoundingClientRect = () => ({ width: 36, height: 36 } as DOMRect)
  return peer
}

async function render(wide = true) {
  const fake = fakeApi({
    'GET settings': () => ok(settingsView({ sidebarUsage: true })),
    'GET cards': () => ok({ status: 'ok', cards: [{ provider: 'claude', name: 'claude', readAt: 'T', windows: [{ name: '7 days', used: 8 }] }] }),
    'POST cards': () => ok({ status: 'ok', cards: [] }),
  })
  await act(async () => root.render(h(SidebarUsage, { api: fake.api, wide } as never)))
  await flush()
}
const form = () => row.querySelector('[data-dmg-sidebar-form]')?.getAttribute('data-dmg-sidebar-form')
/** Neighbour changes reach the component through the row's MutationObserver. */
async function mutate(change: () => void) { await act(async () => { change(); await Promise.resolve() }); await flush() }

describe('footer lane — 组件挂在真实 footer 行里', () => {
  it('宽侧栏且独占一行：渲染卡片', async () => {
    await render()
    expect(form()).toBe('card')
    expect(row.querySelector('[data-dmg-sidebar]')).not.toBeNull()
  })

  it('挂载时同行已有邻居：直接是 36×36 inline 图标', async () => {
    row.append(neighbour())
    await render()
    expect(form()).toBe('icon')
    expect(row.querySelector('.dmg-sidebar-rail.is-inline')).not.toBeNull()
  })

  it('邻居出现后收成图标，离开后恢复卡片（形态切换后 watcher 重新挂到新节点上）', async () => {
    await render()
    expect(form()).toBe('card')
    const peer = neighbour()
    await mutate(() => row.append(peer))
    expect(form()).toBe('icon')
    await mutate(() => peer.remove())
    expect(form()).toBe('card')
    // Round-trip again: a watcher left on the detached node would miss this.
    await mutate(() => row.append(peer))
    expect(form()).toBe('icon')
  })

  it('footer 纵向堆叠（移动端）：图标', async () => {
    row.style.flexDirection = 'column'
    await render()
    expect(form()).toBe('icon')
  })

  it('侧栏收起：恒为图标，且不带 inline 修饰', async () => {
    await render(false)
    expect(form()).toBe('icon')
    expect(row.querySelector('.dmg-sidebar-rail.is-inline')).toBeNull()
  })

  it('图标形态下打开的浮层，在切回卡片时收起，不会变成展开的卡片盖住侧栏', async () => {
    const peer = neighbour()
    row.append(peer)
    await render()
    const button = row.querySelector<HTMLButtonElement>('.dmg-sidebar-rail')!
    await act(async () => button.click())
    await flush()
    expect(button.getAttribute('aria-expanded')).toBe('true')
    await mutate(() => peer.remove())
    expect(form()).toBe('card')
    expect(row.querySelector('[data-dmg-sidebar]')!.getAttribute('data-open')).toBe('false')
  })
})
