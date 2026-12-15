import { describe, expect, test } from 'claude-code/testing'

import { backdropAt } from './backdrop'
import type { BackdropState } from './backdrop'
import { DEFAULT_CLOCKS, parseClocks } from './clocks'
import { LAYOUT, SCENE } from './scene'

const NOW = Date.parse('2026-11-24T10:00:00Z')
const { clocks } = parseClocks(DEFAULT_CLOCKS)
const NORMAL: BackdropState = { clocks, confab: '<text>MEET</text>', onCall: '<text>ON</text>', isLowPower: false, isRedAlert: false }
const rootOf = (svg: string) => svg.slice(0, svg.indexOf('>') + 1)

describe('backdrop', () => {
  test('the generated scene has each place the mod fills in, once', async () => {
    for (const marker of ['{{classes}}', '{{vars}}', '<!-- clocks -->', '<!-- confab -->', '<!-- oncall -->']) {
      expect(SCENE.split(marker).length).toBe(2)
    }
  })

  test('the scene is filled in and told the time', async () => {
    const out = backdropAt(NOW, NORMAL)
    expect(out.includes('{{')).toBe(false)
    expect(rootOf(out)).toContain('class="bridge "')
    expect(rootOf(out)).toContain('--t: ')
    expect(rootOf(out)).toContain('--confab-y: 0px; --oncall-y: 0px; --lower-y: 0px;')
    expect(out).toContain('>21:00<') // Sydney
    expect(out).toContain('<text>MEET</text>')
    expect(out).toContain('<text>ON</text>')
  })

  test('red alert, low power and each hidden block are classes on the root', async () => {
    const out = backdropAt(NOW, { ...NORMAL, clocks: null, confab: null, onCall: null, isLowPower: true, isRedAlert: true })
    expect(rootOf(out)).toContain('class="bridge red-alert low-power no-stardate no-confab no-oncall"')
    expect(out).not.toContain('>21:00<') // no clocks drawn
    // and the scene defines what each class does, and moves each block by what the mod says
    for (const rule of ['.bridge.red-alert {', '.red-alert .ra {', '.low-power * {', '.no-stardate .stardate, .no-confab .confab, .no-oncall .oncall {', '.confab { transform: translateY(var(--confab-y)); }', '.oncall { transform: translateY(var(--oncall-y)); }', '.lower { transform: translateY(var(--lower-y)); }']) {
      expect(SCENE).toContain(rule)
    }
  })

  test('a block left out is closed up by everything below it', async () => {
    const { stardateHeight: s, confabHeight: c, onCallHeight: o } = LAYOUT
    const moved = (state: Partial<BackdropState>) => /--confab-y: (-?\d+)px; --oncall-y: (-?\d+)px; --lower-y: (-?\d+)px;/.exec(rootOf(backdropAt(NOW, { ...NORMAL, ...state })))?.slice(1).map(Number)
    expect(moved({ clocks: null })).toEqual([-s, -s, -s])
    expect(moved({ confab: null })).toEqual([0, -c, -c])
    expect(moved({ onCall: null })).toEqual([0, 0, -o])
    expect(moved({ clocks: null, confab: null, onCall: null })).toEqual([-s, -s - c, -s - c - o])
  })

  test('more clocks shift what is below them', async () => {
    const six = parseClocks('UTC, UTC, UTC, UTC, UTC, UTC').clocks
    expect(rootOf(backdropAt(NOW, { ...NORMAL, clocks: six }))).toContain('--confab-y: 52px; --oncall-y: 52px; --lower-y: 52px;')
  })
})
