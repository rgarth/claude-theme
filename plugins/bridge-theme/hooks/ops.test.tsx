import { expect, test } from 'claude-code/testing'

import { stubEngine, toolReply } from './test-engine'

const OPS = {
  plugin: 'bridge-theme',
  component: 'Pane',
  requestId: 'bridge-ops',
  surface: 'desktop',
  props: { title: 'Ops', isFocused: true, bodyColumns: 80, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const
const RAIL = {
  plugin: 'bridge-theme',
  component: 'AbovePrompt',
  surface: 'desktop',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 3, bodyColumns: 80, scroll: { offset: 0, bodyRows: 3 }, view: {} },
} as const
const BACKDROP = { plugin: 'bridge-theme', component: 'Backdrop', surface: 'desktop', props: { scene: 'bridge', plugin: 'bridge-theme', glass: false } } as const
const typed = (command: string, args = '') => ({ command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } }) as const

test('the OPS panel opens from the rail and from /bridge-ops', async ($, on) => {
  const { opened } = stubEngine(on)
  const rail = await $.ui.mount(RAIL)
  await rail.press({ key: 'ops' })
  expect((await $.command.run(typed('bridge-ops'))).text).toBe('OPS panel opened.')
  expect(opened).toEqual(['bridge-ops', 'bridge-ops'])
})

test('each station on the OPS panel shows how it stands and switches with one press', async ($, on) => {
  const { store, looks, opened } = stubEngine(on)
  on('mcp.connect', () => ({ value: { isConnected: true as const, server: 'claude.ai Google Calendar' } }))
  const asked: string[] = []
  on('mcp.call', (_, e) => {
    asked.push(e.tool)
    return { value: toolReply({ timeZone: 'UTC', events: [{ summary: 'Senior staff', status: 'confirmed', start: { dateTime: '2026-11-24T10:30:00Z' } }] }) }
  })
  // The <svg> tag of the backdrop, where the mod's classes go.
  const root = async () => {
    const backdrop = await $.ui.mount(BACKDROP)
    const source = String((await backdrop.find({ type: 'Svg' }))?.props.source)
    await backdrop.unmount()
    return source.slice(0, source.indexOf('>') + 1)
  }
  const ops = await $.ui.mount(OPS)
  const order = async (key: string) => (await ops.find({ type: 'Button', key }))?.props.label
  const texts = async () => (await ops.findAll({ type: 'Text' })).map(t => t.text ?? '')

  // As a session starts: clocks drawn, no calendar, no PagerDuty schedules set, all clear, at warp.
  expect(await texts()).toEqual(expect.arrayContaining(['STARDATE', '● ONLINE', 'NEXT CONFAB', '○ OFFLINE', 'BRIDGE CREW', '○ NO SCHEDULES', 'RED ALERT', '○ ALL CLEAR', 'ENGINES', '● WARP']))
  expect(await order('crew')).toBeUndefined() // nothing to switch without schedules

  expect(await order('stardate')).toBe('TAKE OFFLINE')
  await ops.press({ key: 'stardate' })
  expect(await order('stardate')).toBe('BRING ONLINE')
  expect(store.get('isStardateOff')).toBe(true)
  expect(await root()).toContain('no-stardate')
  expect((await $.command.run(typed('star-date', 'on'))).text).toBe('STARDATE on.') // the command is the same switch
  expect(await root()).not.toContain('no-stardate')
  expect(await order('stardate')).toBe('TAKE OFFLINE')

  expect(asked).toEqual([])
  await ops.press({ key: 'confab' }) // online reads the calendar at once
  expect(await order('confab')).toBe('TAKE OFFLINE')
  expect(store.get('isConfabOn')).toBe(true)
  expect(asked).toEqual(['list_events'])
  await ops.press({ key: 'confab' })
  expect(store.get('isConfabOn')).toBe(false)
  expect(await root()).toContain('no-confab')

  await ops.press({ key: 'red-alert' })
  expect(await order('red-alert')).toBe('STAND DOWN')
  expect(await texts()).toContain('● SOUNDING')
  await ops.press({ key: 'red-alert' })
  expect(looks).toEqual(['Bridge Theme: Red Alert', 'Bridge Theme'])

  await ops.press({ key: 'engines' })
  expect(await order('engines')).toBe('GO TO WARP')
  expect(store.get('isLowPower')).toBe(true)
  await ops.press({ key: 'engines' })

  await ops.press({ key: 'clocks' })
  expect(opened).toEqual(['bridge-clocks'])
})
