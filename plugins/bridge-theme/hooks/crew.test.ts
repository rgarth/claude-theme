import { expect, test } from 'claude-code/testing'

import { stubEngine } from './test-engine'

const OPTIONS = { pagerdutyServer: 'pagerduty', primarySchedule: 'PRIMARY', secondarySchedule: 'SECONDARY', incidentScope: 'teams' }
const NAMES: Record<string, string> = { PRIMARY: 'Ada Lovelace', SECONDARY: 'Grace Hopper' }
const answer = (json: unknown) => ({ value: { content: [{ type: 'text' as const, text: JSON.stringify(json) }], isError: false } })
// A schedule with one shift, 09:00 to 17:00, around the stub clock's 10:00.
const rota = (schedule: string) =>
  answer({ id: schedule, final_schedule: { rendered_schedule_entries: [{ user: { summary: NAMES[schedule] }, start: '2026-11-24T10:00:00Z', end: '2026-11-24T17:00:00Z' }] } })

test('on-call names survive the incident lookup finishing second', { options: OPTIONS }, async ($, on) => {
  stubEngine(on)
  on('clock.sleep', () => new Promise(() => {})) // the command's 7-second limit never runs out here

  // Answer both schedules first and the incidents just after them: the order
  // that used to lose the names.
  let onCallAnswered!: () => void
  const onCallDone = new Promise<void>(resolve => (onCallAnswered = resolve))
  on('mcp.call', async (_, e) => {
    if (e.tool === 'browse_schedules') {
      const schedule = String((e.args.request as { schedule_id?: string }).schedule_id)
      if (schedule === 'SECONDARY') onCallAnswered()
      return rota(schedule)
    }
    await onCallDone
    await Promise.resolve()
    return answer({ response: [{ incident_number: 7, status: 'triggered', service: { summary: 'Warp core' } }] })
  })

  const typed = { command: 'bridge-crew', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const
  const { text } = await $.command.run(typed)
  expect(text).toContain('Primary: ADA L. until 17:00 UTC')
  expect(text).toContain('Secondary: GRACE H. until 17:00 UTC')
  expect(text).toContain('Open high-urgency escalations: 1')
})

test('/bridge-crew waits for a server that is still connecting', { options: OPTIONS }, async ($, on) => {
  stubEngine(on)
  // The 7-second limit never runs out; the 1-second waits between tries pass at once.
  on('clock.sleep', (_, e) => (e.ms >= 7_000 ? new Promise(() => {}) : { value: undefined }))

  let calls = 0
  on('mcp.call', (_, e) => {
    calls += 1
    // The first round of three lookups finds no server yet. A test hook can't
    // make $.mcp.call reject with the engine's own words, so they arrive as a
    // tool error, which the mod reads the same way.
    if (calls <= 3) return { value: { content: [{ type: 'text' as const, text: 'no connected MCP tool "x"' }], isError: true } }
    if (e.tool === 'browse_schedules') return rota(String((e.args.request as { schedule_id?: string }).schedule_id))
    return answer({ response: [] })
  })

  const typed = { command: 'bridge-crew', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const
  const { text } = await $.command.run(typed)
  expect(text).toContain('Primary: ADA L. until 17:00 UTC')
  expect(text).toContain('Open high-urgency escalations: 0')
})
