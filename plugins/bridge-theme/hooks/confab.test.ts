import { expect, test } from 'claude-code/testing'

import { stubEngine, toolReply } from './test-engine'

declare const setTimeout: (run: () => void, ms: number) => unknown
// Lets the mod's own work go on until `isSo`, for at most a second.
async function until(isSo: () => boolean | Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 100 && !(await isSo()); tries++) await new Promise<void>(resolve => setTimeout(resolve, 10))
}

const SERVER = 'claude.ai Google Calendar' // plugin.json's default
const typed = (args: string) => ({ command: 'next-confab', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } }) as const
const BACKDROP = { plugin: 'bridge-theme', component: 'Backdrop', surface: 'desktop', props: { scene: 'bridge', plugin: 'bridge-theme', glass: false } } as const
// The command's 7-second limit never runs out; shorter waits pass at once.
const waitsPassAtOnce = (_: unknown, e: { ms: number }) => (e.ms >= 7_000 ? new Promise<never>(() => {}) : { value: undefined })
// One meeting half an hour after the stub clock's 10:00 UTC, on a calendar kept in Sydney time.
const week = {
  value: toolReply({
    timeZone: 'Australia/Sydney',
    events: [{ summary: 'Senior staff', status: 'confirmed', start: { dateTime: '2026-11-24T10:30:00Z' }, conferenceUrl: 'https://meet.example.com/staff' }],
  }),
}

test('the calendar is not read until /next-confab on, and not after /next-confab off', async ($, on) => {
  stubEngine(on)
  on('clock.sleep', waitsPassAtOnce)
  on('mcp.connect', () => ({ value: { isConnected: true as const, server: SERVER } }))
  const asked: string[] = []
  on('mcp.call', (_, e) => {
    asked.push(`${e.server} ${e.tool}`)
    return week
  })
  const drawn = async () => {
    const backdrop = await $.ui.mount(BACKDROP)
    const source = String((await backdrop.find({ type: 'Svg' }))?.props.source)
    await backdrop.unmount()
    return { root: source.slice(0, source.indexOf('>') + 1), source } // root: the <svg> tag, where the mod's classes go
  }

  expect((await $.command.run(typed(''))).text).toContain('NEXT CONFAB is off')
  expect((await drawn()).root).toContain('no-confab')
  expect(asked).toEqual([])

  const { text } = await $.command.run(typed('on'))
  expect(text).toBe('Next confab: SENIOR STAFF at 21:30 Australia/Sydney time (in 30 min)\nhttps://meet.example.com/staff')
  expect(asked).toEqual([`${SERVER} list_events`])
  const { root, source } = await drawn()
  expect(root).not.toContain('no-confab')
  expect(source).toContain('>SENIOR STAFF<')
  expect(source).toContain('>IN 30 MIN<')

  expect((await $.command.run(typed('off'))).text).toContain('no more calendar lookups')
  await $.command.run(typed(''))
  expect(asked.length).toBe(1)
  expect((await drawn()).root).toContain('no-confab')
})

test('a connector that has not joined the session yet is waited for, and the block fills in when it does', async ($, on) => {
  stubEngine(on)
  // The command's 7 seconds pass at once; the wait for the connector goes on, a second at a time, when the test says.
  const waits: (() => void)[] = []
  on('clock.sleep', (_, e) => (e.ms >= 7_000 ? { value: undefined } : new Promise(resolve => waits.push(() => resolve({ value: undefined })))))
  let hasJoined = false
  on('mcp.connect', () => (hasJoined ? { value: { isConnected: true as const, server: SERVER } } : { value: { isConnected: false as const, reason: 'unlisted' as const, message: 'No server of that name.' } }))
  // No desktop app to ask about connectors: only the calendar answers.
  on('mcp.call', (_, e) => (e.tool === 'list_events' ? week : { value: { content: [{ type: 'text' as const, text: 'no such server' }], isError: true } }))
  const isDrawn = async () => {
    const backdrop = await $.ui.mount(BACKDROP)
    const source = String((await backdrop.find({ type: 'Svg' }))?.props.source)
    await backdrop.unmount()
    return source.includes('>SENIOR STAFF<')
  }

  expect((await $.command.run(typed('on'))).text).toContain("hasn't joined this session yet")
  expect(await isDrawn()).toBe(false)
  await until(() => waits.length > 0) // the lookup is between tries
  hasJoined = true
  waits.shift()?.()
  await until(isDrawn)
  expect(await isDrawn()).toBe(true)
  await $.command.run(typed('off'))
})

test('/next-confab says why when Google Calendar is not connected', async ($, on) => {
  stubEngine(on)
  on('clock.sleep', () => new Promise<never>(() => {})) // any wait would hang the test
  on('mcp.connect', () => ({ value: { isConnected: false as const, reason: 'auth' as const, message: 'Run /mcp to sign in.' } }))
  let lookups = 0
  on('mcp.call', () => {
    lookups += 1
    return week
  })

  expect((await $.command.run(typed('on'))).text).toBe("Google Calendar isn't connected. Run /mcp to sign in.")
  expect(lookups).toBe(0)
})
