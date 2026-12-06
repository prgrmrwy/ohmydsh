// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { cardFormFor, footerFormFor, measureFooterSeat, type FooterSeatFacts, type FooterSeatView } from '../src/client/footer-lane.js'

const facts = (patch: Partial<FooterSeatFacts> = {}): FooterSeatFacts => ({
  row: {} as Element, lane: true, wrapped: false, count: 1, rowWidth: 300, ...patch,
})

describe('cardFormFor — §25 卡片型占用者', () => {
  it('折叠侧栏恒为图标', () => {
    expect(cardFormFor(facts(), false)).toBe('icon')
    expect(cardFormFor(facts({ count: 1, row: null }), false)).toBe('icon')
  })

  it('宽态且独占一行时保留卡片', () => {
    expect(cardFormFor(facts({ count: 1 }), true)).toBe('card')
  })

  it('有邻居时降级为 36×36 图标', () => {
    expect(cardFormFor(facts({ count: 2 }), true)).toBe('icon')
    expect(cardFormFor(facts({ count: 5 }), true)).toBe('icon')
  })

  it('纵向堆叠（移动端 footer）降级为图标', () => {
    expect(cardFormFor(facts({ lane: false, count: 1 }), true)).toBe('icon')
  })

  it('量不到行时保留旧卡片，避免误降级', () => {
    expect(cardFormFor(facts({ row: null, count: 0 }), true)).toBe('card')
  })
})

describe('measureFooterSeat — 自带按钮不重复计数', () => {
  /** 一个最小 DOM：footerActions(flex row) > slotOut(contents) > entry(button) + 邻居 */
  const build = (neighbours: number): { entry: Element; view: FooterSeatView } => {
    const row = document.createElement('div')
    const slot = document.createElement('div')
    const entry = document.createElement('button')
    slot.append(entry)
    row.append(slot)
    for (let index = 0; index < neighbours; index += 1) {
      const peer = document.createElement('button')
      peer.getBoundingClientRect = () => ({ width: 36, height: 36 } as DOMRect)
      row.append(peer)
    }
    document.body.append(row)
    const display = new Map<Element, string>([[row, 'flex'], [slot, 'contents'], [entry, 'block']])
    const view: FooterSeatView = {
      getComputedStyle: (element: Element) => ({
        display: display.get(element) ?? 'block',
        flexDirection: 'row',
        flexWrap: 'nowrap',
        position: 'static',
      }),
    }
    return { entry, view }
  }

  it('独占时 count 为 1', () => {
    const { entry, view } = build(0)
    expect(measureFooterSeat(entry, view).count).toBe(1)
  })

  it('每个可见邻居各加一', () => {
    const { entry, view } = build(2)
    expect(measureFooterSeat(entry, view).count).toBe(3)
  })
})

describe('footerFormFor — 按钮型不变', () => {
  it('维持参考实现的判定', () => {
    expect(footerFormFor(facts({ count: 1, rowWidth: 200 }), true)).toBe('label')
    expect(footerFormFor(facts({ count: 2, rowWidth: 200 }), true)).toBe('icon')
    expect(footerFormFor(facts({ count: 3, rowWidth: 900 }), true)).toBe('icon')
  })
})
