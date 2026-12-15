import { describe, expect, test } from 'claude-code/testing'

import { confabSvg, fetchAgenda, nextConfab, titleLines, whenLabel } from './calendar'
import type { Agenda } from './calendar'
import { ACQUIRING } from './pagerduty'
import { LAYOUT } from './scene'
import { toolReply } from './test-engine'

const ZONE = 'Australia/Sydney'
const now = Date.parse('2026-12-15T16:20:00+11:00') // a Tuesday afternoon in Sydney
const at = (local: string) => Date.parse(`${local}+11:00`)
const timed = (summary: string, local: string, more: Record<string, unknown> = {}) => ({ summary, status: 'confirmed', start: { dateTime: `${local}+11:00` }, ...more })
const ok = (value: Agenda) => ({ status: 'ok' as const, value })

describe('NEXT CONFAB block', () => {
  test('the agenda is the timed meetings ahead, without all-day, cancelled or declined ones', async () => {
    let asked: Record<string, unknown> = {}
    const call = async (_s: string, tool: string, args: Record<string, unknown>) => {
      asked = { tool, ...args }
      return toolReply({
        timeZone: ZONE,
        events: [
          { summary: 'Assessments due', start: { date: '2026-12-07' } },
          timed('Retro', '2026-12-16T09:00:00', { conferenceUrl: 'https://meet.example.com/retro', htmlLink: 'https://calendar.example.com/retro' }),
          timed('Interview', '2026-12-15T16:30:00', { htmlLink: 'https://calendar.example.com/interview' }),
          timed('Called off', '2026-12-15T17:00:00', { status: 'cancelled' }),
          timed('Not going', '2026-12-15T17:30:00', { attendees: [{ self: true, responseStatus: 'declined' }] }),
          timed('Someone else said no', '2026-12-15T18:00:00', { attendees: [{ responseStatus: 'declined' }, { self: true, responseStatus: 'accepted' }] }),
          { status: 'confirmed', start: { dateTime: '2026-12-15T19:00:00+11:00' }, conferenceUrl: 'javascript:alert(1)' },
        ],
      })
    }
    const got = await fetchAgenda(call, 'cal')
    expect(got.zone).toBe(ZONE)
    expect(got.confabs).toEqual([
      { title: 'INTERVIEW', start: at('2026-12-15T16:30:00'), url: 'https://calendar.example.com/interview' },
      { title: 'SOMEONE ELSE SAID NO', start: at('2026-12-15T18:00:00'), url: undefined },
      { title: 'BUSY', start: at('2026-12-15T19:00:00'), url: undefined }, // no title to show, and no link but an https one
      { title: 'RETRO', start: at('2026-12-16T09:00:00'), url: 'https://meet.example.com/retro' },
    ])
    expect(asked).toEqual({ tool: 'list_events', orderBy: 'startTime', pageSize: 5, eventType: ['DEFAULT'] }) // no times: from now, for a week
  })

  test('the week is read a few events at a time, until there are meetings enough', async () => {
    const pages: Record<string, unknown> = {
      first: { timeZone: ZONE, nextPageToken: 'p2', events: [{ summary: 'Leave', start: { date: '2026-12-15' } }, timed('One', '2026-12-15T17:00:00')] },
      p2: { nextPageToken: 'p3', events: [timed('Two', '2026-12-15T18:00:00'), timed('Three', '2026-12-16T09:00:00')] },
      p3: { events: [timed('Never read', '2026-12-17T09:00:00')] },
    }
    const asked: unknown[] = []
    const got = await fetchAgenda(async (_s, _tool, args) => {
      asked.push(args.pageToken)
      return toolReply(pages[String(args.pageToken ?? 'first')])
    }, 'cal')
    expect(asked).toEqual([undefined, 'p2']) // three meetings found: no third page
    expect(got.confabs.map(c => c.title)).toEqual(['ONE', 'TWO', 'THREE'])
    expect(got.zone).toBe(ZONE)

    // A calendar that always has another page is not read for ever.
    let calls = 0
    await fetchAgenda(async () => (calls++, toolReply({ nextPageToken: 'more', events: [] })), 'cal')
    expect(calls).toBe(4)
  })

  test('a reply the app saved to a file for its size is named as too large', async () => {
    const saved = { content: [{ type: 'text' as const, text: '<persisted-output>\nOutput too large (56.5KB). Full output saved to: /somewhere' }], isError: false }
    await expect(fetchAgenda(async () => saved, 'cal')).rejects.toThrow('too large')
  })

  test('a calendar with no time zone, or an unknown one, is shown in UTC', async () => {
    expect((await fetchAgenda(async () => toolReply({ events: [] }), 'cal')).zone).toBe('UTC')
    expect((await fetchAgenda(async () => toolReply({ timeZone: 'Mars/Olympus', events: [] }), 'cal')).zone).toBe('UTC')
  })

  test('the next meeting is the next to start, or one begun in the last five minutes', async () => {
    const agenda: Agenda = { zone: ZONE, confabs: [{ title: 'A', start: now - 6 * 60_000 }, { title: 'B', start: now - 4 * 60_000 }, { title: 'C', start: now + 60_000 }] }
    expect(nextConfab(agenda, now)?.title).toBe('B')
    expect(nextConfab(agenda, now + 2 * 60_000)?.title).toBe('C')
    expect(nextConfab(agenda, now + 10 * 60_000)).toBe(undefined)
  })

  test('how far off is said in the fewest words, by the calendar\'s own days', async () => {
    expect(whenLabel(now - 60_000, now, ZONE)).toBe('NOW')
    expect(whenLabel(at('2026-12-15T16:30:00'), now, ZONE)).toBe('IN 10 MIN')
    expect(whenLabel(at('2026-12-15T19:00:00'), now, ZONE)).toBe('TODAY')
    expect(whenLabel(at('2026-12-16T08:00:00'), now, ZONE)).toBe('TOMORROW') // still the 15th in UTC
    expect(whenLabel(at('2026-12-18T10:00:00'), now, ZONE)).toBe('FRIDAY')
  })

  test('a title takes two lines at most, broken between words', async () => {
    expect(titleLines('RETRO', 24)).toEqual(['RETRO'])
    expect(titleLines('INTERVIEW - ADA LOVELACE - SITE RELIABILITY ENGINEER', 24)).toEqual(['INTERVIEW - ADA LOVELACE', '- SITE RELIABILITY ENGI…'])
    expect(titleLines('SUPERCALIFRAGILISTICEXPIALIDOCIOUS', 24)).toEqual(['SUPERCALIFRAGILISTICEXP…'])
  })

  test('the block says what state it is in, and draws the time in the calendar\'s zone', async () => {
    expect(confabSvg(ACQUIRING, now)).toContain('ACQUIRING')
    expect(confabSvg({ status: 'offline', message: 'needs sign-in' }, now)).toContain('NOT CONNECTED')
    expect(confabSvg({ status: 'failed', message: 'x' }, now)).toContain('NO SIGNAL')
    expect(confabSvg(ok({ zone: ZONE, confabs: [] }), now)).toContain('NONE THIS WEEK')
    const svg = confabSvg(ok({ zone: ZONE, confabs: [{ title: 'Q&A <LIVE>', start: at('2026-12-15T16:30:00') }] }), now)
    expect(svg).toContain('>IN 10 MIN<')
    expect(svg).toContain('>16:30<')
    expect(svg).toContain('Q&amp;A &lt;LIVE&gt;')
  })

  test('the tallest NEXT CONFAB block fits in the room the scene leaves for it', async () => {
    const tallest = confabSvg(ok({ zone: ZONE, confabs: [{ title: 'A VERY LONG TITLE THAT RUNS ON AND ON OVER TWO WHOLE LINES', start: now + 60_000 }] }), now)
    const bottom = Math.max(...[...tallest.matchAll(/ y="(\d+)"/g)].map(m => Number(m[1])))
    expect(bottom + 24).toBeLessThanOrEqual(LAYOUT.confabHeight) // 24: room above the next heading
  })
})
