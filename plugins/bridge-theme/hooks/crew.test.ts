import { expect, test } from 'claude-code/testing'

import { SITE, rotaReply, stubEngine, toolReply } from './test-engine'

const OPTIONS = { primarySchedule: 'PRIMARY', secondarySchedule: 'SECONDARY' }
const SERVER = 'claude.ai PagerDuty' // plugin.json's default
const NAMES: Record<string, string> = { PRIMARY: 'Ada Lovelace', SECONDARY: 'Grace Hopper' }
const BRIDGE_CREW = { command: 'bridge-crew', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const

const connected = { value: { isConnected: true as const, server: SERVER } }
const refused = (reason: 'unlisted' | 'auth', message: string) => ({ value: { isConnected: false as const, reason, message } })
// A schedule with one shift, to 17:00, running at the stub clock's 10:00.
const rota = (args: Record<string, unknown>) => {
  const schedule = String((args.request as { schedule_id?: string }).schedule_id)
  return { value: rotaReply([NAMES[schedule] ?? '', '2026-11-24T10:00:00Z', '2026-11-24T17:00:00Z']) }
}
const incidents = (...numbers: number[]) => ({
  value: toolReply({
    response: numbers.map(n => ({ id: `Q${n}`, incident_number: n, status: n % 2 ? 'triggered' : 'acknowledged', service: { summary: 'Warp core' } })),
  }),
})
const RAIL = {
  plugin: 'bridge-theme',
  component: 'AbovePrompt',
  surface: 'desktop',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 3, bodyColumns: 80, scroll: { offset: 0, bodyRows: 3 }, view: {} },
} as const
// The command's 7-second limit never runs out; shorter waits pass at once.
const waitsPassAtOnce = (_: unknown, e: { ms: number }) => (e.ms >= 7_000 ? new Promise<never>(() => {}) : { value: undefined })

test('on-call names survive the incident lookup finishing second', { options: OPTIONS }, async ($, on) => {
  stubEngine(on)
  on('clock.sleep', waitsPassAtOnce)
  on('mcp.connect', () => connected)

  // Answer both schedules first and the incidents just after them: the order
  // that used to lose the names.
  let onCallAnswered!: () => void
  const onCallDone = new Promise<void>(resolve => (onCallAnswered = resolve))
  const asked = new Set<string>()
  on('mcp.call', async (_, e) => {
    asked.add(e.server)
    if (e.tool === 'browse_schedules') {
      if (JSON.stringify(e.args).includes('SECONDARY')) onCallAnswered()
      return rota(e.args)
    }
    await onCallDone
    await Promise.resolve()
    return incidents(7)
  })

  const { text } = await $.command.run(BRIDGE_CREW)
  expect(text).toContain('Primary: ADA L. until 17:00 UTC')
  expect(text).toContain('Secondary: GRACE H. until 17:00 UTC')
  expect(text).toContain('Open high-urgency escalations: 1')
  expect([...asked]).toEqual([SERVER])
})

test('/bridge-crew waits for a server that is still joining the session', { options: OPTIONS }, async ($, on) => {
  stubEngine(on)
  on('clock.sleep', waitsPassAtOnce)
  let asks = 0
  on('mcp.connect', () => ((asks += 1) <= 2 ? refused('unlisted', 'No server of that name.') : connected))
  on('mcp.call', (_, e) => (e.tool === 'browse_schedules' ? rota(e.args) : incidents()))

  const { text } = await $.command.run(BRIDGE_CREW)
  expect(text).toContain('Primary: ADA L. until 17:00 UTC')
  expect(text).toContain('Open high-urgency escalations: 0')
})

// The desktop app lists a claude.ai connector under an ID that changes, and says which in its own list.
const appList = (...servers: { name: string; id?: string; kind: string; status: string }[]) => ({ value: toolReply({ servers }) })
const UNLISTED = refused('unlisted', 'No server of that name.')

test('in the desktop app the connector is found by name, under the ID it has now', { options: OPTIONS }, async ($, on) => {
  stubEngine(on)
  on('clock.sleep', waitsPassAtOnce)
  on('mcp.connect', () => UNLISTED)
  let id = 'id-before'
  const asked: string[] = []
  on('mcp.call', (_, e) => {
    if (e.server === 'ccd_connectors') {
      return appList(
        { name: 'pagerduty', kind: 'plugin', status: 'connected' }, // another server of the name: not the connector
        { name: 'PagerDuty', id, kind: 'connector', status: 'connected' },
      )
    }
    asked.push(e.server)
    return e.tool === 'browse_schedules' ? rota(e.args) : incidents()
  })

  expect((await $.command.run(BRIDGE_CREW)).text).toContain('Primary: ADA L. until 17:00 UTC')
  id = 'id-after' // the app gave the connector a new ID
  expect((await $.command.run(BRIDGE_CREW)).text).toContain('Primary: ADA L. until 17:00 UTC')
  expect([...new Set(asked)]).toEqual(['id-before', 'id-after'])
})

test('in the desktop app a connector that is signed out says so, and nothing is looked up', { options: OPTIONS }, async ($, on) => {
  stubEngine(on)
  on('clock.sleep', () => new Promise<never>(() => {}))
  on('mcp.connect', () => UNLISTED)
  let lookups = 0
  on('mcp.call', (_, e) => {
    if (e.server === 'ccd_connectors') return appList({ name: 'PagerDuty', id: 'id-now', kind: 'connector', status: 'needs_auth' })
    lookups += 1
    return incidents()
  })

  const { text } = await $.command.run(BRIDGE_CREW)
  expect(text).toBe('PagerDuty isn\'t connected. The claude.ai connector "PagerDuty" needs you to sign in again, in the connector settings.')
  expect(lookups).toBe(0)
})

test('/bridge-crew says why at once when the server needs a sign-in, and looks nothing up', { options: OPTIONS }, async ($, on) => {
  stubEngine(on)
  on('clock.sleep', () => new Promise<never>(() => {})) // any wait would hang the test
  on('mcp.connect', () => refused('auth', 'Run /mcp to sign in.'))
  let lookups = 0
  on('mcp.call', () => {
    lookups += 1
    return incidents()
  })

  const { text } = await $.command.run(BRIDGE_CREW)
  expect(text).toBe("PagerDuty isn't connected. Run /mcp to sign in.")
  expect(lookups).toBe(0)
})

test('each escalation the panel lists is a link to its PagerDuty page, on the rail and in /bridge-crew', { options: OPTIONS }, async ($, on) => {
  stubEngine(on)
  on('clock.sleep', waitsPassAtOnce)
  on('mcp.connect', () => connected)
  let open = [7, 8]
  on('mcp.call', (_, e) => (e.tool === 'browse_schedules' ? rota(e.args) : incidents(...open)))

  const { text } = await $.command.run(BRIDGE_CREW)
  expect(text).toContain(`#7 WARP CORE (triggered) ${SITE}/incidents/Q7`)
  expect(text).toContain(`#8 WARP CORE (acknowledged) ${SITE}/incidents/Q8`)
  const rail = await $.ui.mount(RAIL)
  const links = async () => (await rail.findAll({ type: 'Link' })).map(l => [l.text, l.props.href])
  expect(await links()).toEqual([
    ['ALERT #7', `${SITE}/incidents/Q7`],
    ['ALERT #8', `${SITE}/incidents/Q8`],
  ])

  // More than three: two and a count, as on the panel, the count opening PagerDuty's list.
  open = [1, 2, 3, 4, 5]
  await $.command.run(BRIDGE_CREW)
  expect(await links()).toEqual([
    ['ALERT #1', `${SITE}/incidents/Q1`],
    ['ALERT #2', `${SITE}/incidents/Q2`],
    ['+3 MORE', `${SITE}/incidents`],
  ])

  open = []
  await $.command.run(BRIDGE_CREW)
  expect(await links()).toEqual([])
  await rail.unmount()
})
