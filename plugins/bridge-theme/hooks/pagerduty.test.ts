import { describe, expect, test } from 'claude-code/testing'

import { fetchEscalations, fetchOnCall, incidentUrl, onCallSvg, shortName } from './pagerduty'
import { LAYOUT } from './scene'
import { SITE, rotaReply, toolReply } from './test-engine'
import { ACQUIRING } from './pagerduty'
import type { Escalation, OnCallPair, PagerDutyConfig, Readings } from './pagerduty'

const cfg: PagerDutyConfig = { server: 'pd', primarySchedule: 'PRI', secondarySchedule: 'SEC', incidentScope: 'teams' }
const reply = (response: unknown) => toolReply({ response, truncated: false })
const now = Date.parse('2026-11-24T02:00:00Z')
const ok = <T>(value: T) => ({ status: 'ok' as const, value })
const failed = (message: string) => ({ status: 'failed' as const, message })
const draw = (onCall: Readings['onCall'], escalations: Readings['escalations']) => onCallSvg({ onCall, escalations })
const ADA: OnCallPair = { primary: { name: 'ADA L.', until: '07:00' } }

describe('PagerDuty block', () => {
  test('names are shortened to first name and initial', async () => {
    expect(shortName('Ada Lovelace')).toBe('ADA L.')
    expect(shortName('Grace Brewster Hopper')).toBe('GRACE H.')
    expect(shortName('Cher')).toBe('CHER')
  })

  test('on-call is the shift running now on each schedule', async () => {
    const asked: { schedule_id: string; action: string; since: string; until: string; include: string[] }[] = []
    const call = async (_server: string, _tool: string, args: Record<string, unknown>) => {
      const request = args.request as (typeof asked)[number]
      asked.push(request)
      return request.schedule_id === 'PRI'
        ? rotaReply(['Ada Lovelace', '2026-11-24T02:00:00Z', '2026-11-24T07:00:00Z'], ['Next Shift', '2026-11-24T07:00:00Z', '2026-11-24T15:00:00Z'])
        : rotaReply(['Grace Hopper', '2026-11-23T20:00:00-06:00', '2026-11-24T01:30:00-06:00']) // the schedule's own time zone
    }
    const got = await fetchOnCall(call, cfg, now)
    expect(got.primary).toEqual({ name: 'ADA L.', until: '07:00' })
    expect(got.secondary).toEqual({ name: 'GRACE H.', until: '07:30' })
    expect(asked.map(a => a.schedule_id).sort()).toEqual(['PRI', 'SEC'])
    expect(asked.find(a => a.schedule_id === 'PRI')).toEqual({
      action: 'get',
      schedule_id: 'PRI',
      since: '2026-11-24T02:00:00.000Z',
      until: '2026-11-25T02:00:00.000Z',
      include: ['final_schedule'],
    })
  })

  test('a shift that runs past the day read has no end time to show', async () => {
    const call = async () => rotaReply(['Ada Lovelace', '2026-11-24T02:00:00Z', '2026-11-25T02:00:00Z'])
    const got = await fetchOnCall(call, { ...cfg, secondarySchedule: '' }, now)
    expect(got.primary).toEqual({ name: 'ADA L.' })
    expect(got.secondary).toBe(undefined)
    expect(draw(ok(got), ok([]))).not.toContain('UNTIL')
  })

  test('nobody is on call in a gap, even with a shift later', async () => {
    const call = async () => rotaReply(['Later Shift', '2026-11-24T09:00:00Z', '2026-11-24T17:00:00Z'])
    expect((await fetchOnCall(call, cfg, now)).primary).toBe(undefined)
    expect((await fetchOnCall(async () => rotaReply(), cfg, now)).primary).toBe(undefined)
  })

  test('escalations are open high-urgency incidents', async () => {
    let args: Record<string, unknown> = {}
    const call = async (_s: string, _t: string, a: Record<string, unknown>) => {
      args = a
      return reply([
        { id: 'Q101', incident_number: 101, status: 'triggered', service: { summary: 'Payments API' } },
        { id: 'Q102', incident_number: 102, status: 'acknowledged', service: { summary: 'Search' } },
      ])
    }
    const got = await fetchEscalations(call, cfg)
    expect(got).toEqual([
      { id: 'Q101', number: 101, service: 'PAYMENTS API', isAcknowledged: false },
      { id: 'Q102', number: 102, service: 'SEARCH', isAcknowledged: true },
    ])
    expect(JSON.stringify(args)).toContain('"urgencies":["high"]')
  })

  test("the account's web address comes from a schedule's own link, and only a PagerDuty one", async () => {
    expect((await fetchOnCall(async () => rotaReply(), cfg, now)).site).toBe(SITE) // with nobody on call, too
    expect(incidentUrl(SITE, 'Q101')).toBe(`${SITE}/incidents/Q101`)
    expect(incidentUrl(SITE)).toBe(`${SITE}/incidents`)
    for (const html_url of ['https://pagerduty.com.example.org/schedules/P1', 'http://starfleet.pagerduty.com/schedules/P1', undefined]) {
      expect((await fetchOnCall(async () => toolReply({ html_url }), cfg, now)).site).toBe(undefined)
    }
  })

  test('a tool error is thrown, not drawn as data', async () => {
    const call = async () => ({ content: [{ type: 'text', text: 'Schedule Not Found' }], isError: true })
    let failed = false
    try { await fetchOnCall(call, cfg, now) } catch { failed = true }
    expect(failed).toBe(true)
  })

  test('the block says what state it is in', async () => {
    expect(draw(ACQUIRING, ACQUIRING)).toContain('ACQUIRING')
    expect(draw(failed('x'), failed('y'))).toContain('NO SIGNAL')
    expect(draw(ACQUIRING, ok([]))).toContain('ALL CLEAR')
    expect(draw({ status: 'offline', message: 'needs sign-in' }, ACQUIRING)).toContain('NOT CONNECTED')
    const many: Escalation[] = Array.from({ length: 5 }, (_, i) => ({ id: `Q${i}`, number: i, service: 'S<&>', isAcknowledged: false }))
    const svg = draw(ok(ADA), ok(many))
    expect(svg).toContain('ESCALATIONS 5')
    expect(svg).toContain('+3 MORE')
    expect(svg).toContain('S&lt;&amp;&gt;')
    expect(svg).toContain('UNTIL 07:00 UTC')
    expect(svg).toContain('>—<') // on-call answered, nobody on the secondary shift
  })

  test('on-call still waiting shows ACQUIRING, not empty, even once incidents are in', async () => {
    const svg = draw(ACQUIRING, ok([]))
    expect(svg).not.toContain('>—<')
    expect(svg.split('ACQUIRING').length).toBe(3) // primary and secondary
  })

  test('the tallest ON CALL block fits in the room the scene leaves for it', async () => {
    const many: Escalation[] = Array.from({ length: 9 }, (_, i) => ({ id: `Q${i}`, number: i, service: 'SERVICE', isAcknowledged: i % 2 === 0 }))
    const tallest = draw(ok({ primary: { name: 'A', until: '07:00' }, secondary: { name: 'B', until: '07:00' } }), ok(many))
    const bottom = Math.max(...[...tallest.matchAll(/ y="(\d+)"/g)].map(m => Number(m[1])))
    expect(bottom + 24).toBeLessThanOrEqual(LAYOUT.onCallHeight) // 24: room above the next heading
  })
})
