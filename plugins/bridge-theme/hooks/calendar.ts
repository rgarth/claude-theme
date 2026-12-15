// The NEXT CONFAB block: the person's next meeting, read through their own
// Google Calendar MCP server.
//
// Nothing account-specific lives here: the server name comes from the mod's
// options, the calendar is the sign-in's primary one, and the sign-in stays
// with the MCP server: OAuth for the claude.ai Google Calendar connector.

import { timeIn } from './clocks'
import { WAITING, cut, escape, jsonOf } from './pagerduty'
import type { Call, Reading } from './pagerduty'
import { LAYOUT } from './scene'

export type Confab = { title: string; start: number; url?: string } // start: ms since the epoch; url: the call, else the event's page
// The meetings ahead, soonest first, and the calendar's own time zone, which times are shown in.
export type Agenda = { zone: string; confabs: Confab[] }

type EventEntry = {
  summary?: string
  status?: string
  start?: { dateTime?: string } // an all-day event has a `date` and no `dateTime`
  htmlLink?: string
  conferenceUrl?: string
  attendees?: { self?: boolean; responseStatus?: string }[]
}
type EventsReply = { timeZone?: string; events?: EventEntry[]; nextPageToken?: string }

// The app hands a tool's reply back only up to a size, and one event with its
// guest list runs to several KB, so the week is read a few events at a time:
// page after page until there are meetings enough to last past the next lookup.
const PAGE = 5
const MAX_PAGES = 4
const ENOUGH = 3
// A meeting that began this recently is still the one to join.
const GRACE = 5 * 60_000

const httpsOf = (url?: string) => (url?.startsWith('https://') ? url : undefined)
// A title as the backdrop can draw it: one line, no control characters.
const plain = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()

function zoneOf(zone?: string): string {
  try {
    timeIn(0, zone ?? '')
    return zone ?? 'UTC'
  } catch {
    return 'UTC'
  }
}

// The timed meetings from now through the next week on the primary calendar,
// leaving out all-day events, cancelled ones and those the person declined.
// With no time given, the server reads from now for seven days.
export async function fetchAgenda(call: Call, server: string): Promise<Agenda> {
  const confabs: Confab[] = []
  let zone: string | undefined
  let pageToken: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const args = { orderBy: 'startTime', pageSize: PAGE, eventType: ['DEFAULT'], ...(pageToken !== undefined && { pageToken }) }
    const reply = jsonOf(await call(server, 'list_events', args)) as EventsReply
    zone ??= reply.timeZone
    for (const e of reply.events ?? []) {
      const start = Date.parse(e.start?.dateTime ?? '')
      const isDeclined = e.attendees?.some(a => a.self === true && a.responseStatus === 'declined') ?? false
      if (Number.isNaN(start) || e.status === 'cancelled' || isDeclined) continue
      confabs.push({ title: plain(e.summary ?? '').toUpperCase() || 'BUSY', start, url: httpsOf(e.conferenceUrl) ?? httpsOf(e.htmlLink) })
    }
    pageToken = reply.nextPageToken || undefined
    if (pageToken === undefined || confabs.length >= ENOUGH) break
  }
  return { zone: zoneOf(zone), confabs: confabs.sort((a, b) => a.start - b.start) }
}

// The next meeting to start, or one that has only just begun.
export function nextConfab(agenda: Agenda, now: number): Confab | undefined {
  return agenda.confabs.find(c => c.start > now - GRACE)
}

const dayIn = (ms: number, zone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)

// How far off a start is, in the fewest words: NOW, IN 12 MIN, TODAY, TOMORROW, or the weekday.
export function whenLabel(start: number, now: number, zone: string): string {
  const minutes = Math.ceil((start - now) / 60_000)
  if (minutes <= 0) return 'NOW'
  if (minutes < 60) return `IN ${minutes} MIN`
  if (dayIn(start, zone) === dayIn(now, zone)) return 'TODAY'
  if (dayIn(start, zone) === dayIn(now + 24 * 3_600_000, zone)) return 'TOMORROW'
  return new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'long' }).format(start).toUpperCase()
}

// A title over at most two lines of `width` characters, broken between words.
export function titleLines(title: string, width: number): string[] {
  const words = title.split(/\s+/).filter(Boolean)
  let first = ''
  while (words.length > 0 && `${first} ${words[0]}`.trim().length <= width) first = `${first} ${words.shift()}`.trim()
  if (first === '') return [cut(title, width)] // a first word too long to fit
  return words.length > 0 ? [first, cut(words.join(' '), width)] : [first]
}

const TITLE_WIDTH = 24

// The SVG under the NEXT CONFAB heading: how far off and the start time on one
// row, as a clock's, then the title. It must fit in LAYOUT.confabHeight.
export function confabSvg(agenda: Reading<Agenda>, now: number): string {
  const { colLeft: L, colRight: R } = LAYOUT
  if (agenda.status !== 'ok') return `<text class="clear" x="${R}" y="30">${WAITING[agenda.status]}</text>`
  const next = nextConfab(agenda.value, now)
  if (next === undefined) return `<text class="clear" x="${R}" y="30">NONE THIS WEEK</text>`
  const { zone } = agenda.value
  let out = `<text class="city" x="${L}" y="30">${whenLabel(next.start, now, zone)}</text>`
  out += `<text class="time" x="${R}" y="30">${timeIn(next.start, zone)}</text>`
  titleLines(next.title, TITLE_WIDTH).forEach((line, i) => {
    out += `<text class="topic" x="${R}" y="${50 + i * 18}">${escape(line)}</text>`
  })
  return out
}
