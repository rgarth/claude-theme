// The NEXT CONFAB block's data: polling the person's own Google Calendar MCP
// server, and /next-confab to switch it on or off or refresh it. calendar.ts
// does the fetching and drawing; this file decides when.
//
// It starts off: the calendar is read only once the person asks.

import type { EngineInterface, Register } from 'claude-code'

import { confabSvg, fetchAgenda, nextConfab, whenLabel } from './calendar'
import type { Agenda } from './calendar'
import { timeIn } from './clocks'
import { PATIENCE, connectionTo } from './connector'
import { flag, setFlag } from './flags'
import { ACQUIRING } from './pagerduty'
import type { Reading } from './pagerduty'

type On = Parameters<Register>[0]

export const CONFAB_COMMAND = {
  name: 'next-confab',
  description: 'Show your next meeting under the clocks: "/next-confab on" starts reading Google Calendar, "/next-confab off" stops; alone, it refreshes',
}

// A week of meetings is read at a time, so the block moves on to the next one
// between lookups; this is how soon a new or moved meeting shows.
const EVERY = 5 * 60_000

let agenda: Reading<Agenda> = ACQUIRING

// The SVG for the NEXT CONFAB block, or null when the backdrop should leave it out.
export function confabPanel(now: number): string | null {
  return flag('isConfabOn') ? confabSvg(agenda, now) : null
}

// Reads the week ahead and stores what came back. Failures stay out of the
// chat: the block shows NOT CONNECTED / NO SIGNAL, and /next-confab says why.
async function read($: EngineInterface, server: string, patience = 0): Promise<void> {
  const link = await connectionTo($, server, patience)
  try {
    if (link.isConnected) agenda = { status: 'ok', value: await fetchAgenda((s, tool, args) => $.mcp.call(s, tool, args), link.server) }
    else agenda = { status: 'offline', message: link.message }
  } catch (error) {
    agenda = { status: 'failed', message: String(error).slice(0, 300) }
  }
  $.ui.invalidate('ui.render')
}

// A new session's connectors join a little after it opens, so a read the
// person asked for waits for the server as a session's first read does. One
// wait at a time: `joining` is that wait while it lasts.
let joining: Promise<void> | undefined
function readWaiting($: EngineInterface, server: string): Promise<void> {
  joining ??= read($, server, PATIENCE.sessionStart).finally(() => (joining = undefined))
  return joining
}

// Reads now and then on a schedule, skipping while the block is off.
export function startConfab($: EngineInterface, server: string): void {
  if (flag('isConfabOn')) void readWaiting($, server)
  $.clock.every(EVERY, () => void (flag('isConfabOn') && read($, server)))
}

// The ops panel's switch: on reads at once, without waiting for the answer.
export async function switchConfab($: EngineInterface, server: string, isOn: boolean): Promise<void> {
  await setFlag($, 'isConfabOn', isOn)
  if (isOn) void readWaiting($, server)
}

// What /next-confab says about what came back.
function report(now: number): string {
  if (agenda.status === 'offline') return `Google Calendar isn't connected. ${agenda.message}`
  if (agenda.status === 'failed') return `The calendar lookup failed: ${agenda.message}`
  if (agenda.status === 'acquiring') return "The calendar lookup hasn't answered yet."
  const next = nextConfab(agenda.value, now)
  if (next === undefined) return 'No meetings in the next 7 days.'
  const { zone } = agenda.value
  const when = `${timeIn(next.start, zone)} ${zone} time (${whenLabel(next.start, now, zone).toLowerCase()})`
  return [`Next confab: ${next.title} at ${when}`, next.url].filter(Boolean).join('\n')
}

// /next-confab [on|off]: refresh and say what came back, or switch the block.
async function confabCommand($: EngineInterface, server: string, args: string): Promise<{ text: string }> {
  const action = args.trim().toLowerCase() || 'refresh'
  if (action === 'off') {
    await setFlag($, 'isConfabOn', false)
    return { text: 'NEXT CONFAB off; no more calendar lookups. "/next-confab on" brings it back.' }
  }
  if (action === 'on') await setFlag($, 'isConfabOn', true)
  else if (action !== 'refresh') return { text: 'Use /next-confab to refresh, /next-confab on to show your next meeting, or /next-confab off to hide it.' }
  if (!flag('isConfabOn')) return { text: 'NEXT CONFAB is off. "/next-confab on" shows your next meeting under the clocks, read from Google Calendar.' }

  // A command must answer within 10 seconds: say where things stand after 7.
  await Promise.race([readWaiting($, server), $.clock.sleep(7_000)])
  if (joining !== undefined) return { text: "Google Calendar hasn't joined this session yet. Still waiting for it: NEXT CONFAB fills in when it connects. If the block ends up NOT CONNECTED, /next-confab says why." }
  return { text: report(await $.clock.now()) }
}

export function registerConfab(on: On, server: string): void {
  on('command.run', { command: 'next-confab' }, ($, e) => confabCommand($, server, e.args))
}
