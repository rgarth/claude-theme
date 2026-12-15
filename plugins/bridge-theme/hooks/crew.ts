// The ON CALL block's data: polling the person's own PagerDuty MCP server, and
// /bridge-crew to refresh it or switch it off. pagerduty.ts does the fetching
// and drawing; this file decides when.

import type { EngineInterface, Register } from 'claude-code'

import { PATIENCE, connectionTo } from './connector'
import { flag, setFlag } from './flags'
import { ACQUIRING, fetchEscalations, fetchOnCall, incidentUrl, onCallSvg } from './pagerduty'
import type { Escalation, OnCall, PagerDutyConfig, Readings } from './pagerduty'

type On = Parameters<Register>[0]
type Part = keyof Readings

export const CREW_COMMAND = {
  name: 'bridge-crew',
  description: 'Refresh the ON CALL panel; "/bridge-crew off" hides it and stops PagerDuty lookups, "/bridge-crew on" brings it back',
}

const PARTS: readonly Part[] = ['onCall', 'escalations']
const EVERY: Record<Part, number> = { onCall: 15 * 60_000, escalations: 5 * 60_000 } // on-call (overrides included) changes rarely
const WHAT: Record<Part, string> = { onCall: 'on-call', escalations: 'incident' }

// Each lookup has its own slot, so one finishing never touches the other's.
const readings: Readings = { onCall: ACQUIRING, escalations: ACQUIRING }

// The panel's config from the mod's options, whose defaults are plugin.json's,
// or null when no schedule is set (then there is no panel and nothing is called).
export function crewConfig(option: (key: string, fallback?: string) => string): PagerDutyConfig | null {
  const scope = option('incidentScope')
  const pd: PagerDutyConfig = {
    server: option('pagerdutyServer'),
    primarySchedule: option('primarySchedule'),
    secondarySchedule: option('secondarySchedule'),
    incidentScope: scope === 'all' || scope === 'assigned' ? scope : 'teams',
  }
  return pd.primarySchedule || pd.secondarySchedule ? pd : null
}

// The SVG for the ON CALL block, or null when the backdrop should leave it out.
export function onCallPanel(pd: PagerDutyConfig | null): string | null {
  return pd !== null && !flag('isOnCallOff') ? onCallSvg(readings) : null
}

// new and ack are one incident's page, coloured as the panel colours it; more is PagerDuty's own list.
export type EscalationLink = { label: string; href: string; kind: 'new' | 'ack' | 'more' }

// The account's web address, once a schedule's reply has given it.
const site = () => (readings.onCall.status === 'ok' ? readings.onCall.value.site : undefined)

// An escalation's PagerDuty page, or undefined while the address isn't known.
function pageOf(e: Escalation): string | undefined {
  const at = site()
  return at !== undefined && e.id ? incidentUrl(at, e.id) : undefined
}

// A link to each escalation the panel lists, for the rail: the backdrop can't
// take a press. As the panel does, more than three show two and a count, which
// opens PagerDuty's own list. None while the panel is off or the address unknown.
export function escalationLinks(pd: PagerDutyConfig | null): EscalationLink[] {
  const at = site()
  if (pd === null || flag('isOnCallOff') || readings.escalations.status !== 'ok' || at === undefined) return []
  const all = readings.escalations.value
  const links = (all.length > 3 ? all.slice(0, 2) : all).flatMap(e => {
    const href = pageOf(e)
    return href === undefined ? [] : [{ label: `ALERT #${e.number}`, href, kind: e.isAcknowledged ? ('ack' as const) : ('new' as const) }]
  })
  const more: EscalationLink[] = all.length > links.length ? [{ label: `+${all.length - links.length} MORE`, href: incidentUrl(at), kind: 'more' }] : []
  return [...links, ...more]
}

// Looks one part up and stores the answer in its slot.
async function fetchInto($: EngineInterface, pd: PagerDutyConfig, part: Part): Promise<void> {
  const call = (server: string, tool: string, args: Record<string, unknown>) => $.mcp.call(server, tool, args)
  if (part === 'onCall') readings.onCall = { status: 'ok', value: await fetchOnCall(call, pd, await $.clock.now()) }
  else readings.escalations = { status: 'ok', value: await fetchEscalations(call, pd) }
}

// Looks `parts` up and stores what came back, each as soon as it answers.
// Failures stay out of the chat: the panel shows NOT CONNECTED / NO SIGNAL,
// and /bridge-crew gives the details.
async function read($: EngineInterface, pd: PagerDutyConfig, parts: readonly Part[], patience = 0): Promise<void> {
  const link = await connectionTo($, pd.server, patience)
  await Promise.all(
    parts.map(async part => {
      try {
        if (link.isConnected) await fetchInto($, { ...pd, server: link.server }, part) // the name it runs under here
        else readings[part] = { status: 'offline', message: link.message }
      } catch (error) {
        readings[part] = { status: 'failed', message: String(error).slice(0, 300) }
      }
      $.ui.invalidate('ui.render')
    }),
  )
}

// Reads both now and then each on its own schedule, skipping while the panel is off.
export function startCrew($: EngineInterface, pd: PagerDutyConfig): void {
  if (!flag('isOnCallOff')) void read($, pd, PARTS, PATIENCE.sessionStart)
  for (const part of PARTS) $.clock.every(EVERY[part], () => void (flag('isOnCallOff') || read($, pd, [part])))
}

// The ops panel's switch: on reads at once, without waiting for the answer.
export async function switchCrew($: EngineInterface, pd: PagerDutyConfig | null, isOn: boolean): Promise<void> {
  await setFlag($, 'isOnCallOff', !isOn)
  if (isOn && pd !== null) void read($, pd, PARTS, PATIENCE.command)
}

const who = (label: string, o?: OnCall) => `${label}: ${o ? o.name + (o.until ? ` until ${o.until} UTC` : '') : 'none found'}`

// What /bridge-crew says about what came back.
function report(): string {
  const { onCall, escalations } = readings
  for (const reading of [onCall, escalations]) {
    if (reading.status === 'offline') return `PagerDuty isn't connected. ${reading.message}`
  }
  const unanswered = (part: Part, r: Exclude<Readings[Part], { status: 'ok' }>) =>
    r.status === 'acquiring' ? `The ${WHAT[part]} lookup hasn't answered yet.` : `The ${WHAT[part]} lookup failed: ${r.message}`
  return [
    onCall.status === 'ok' ? `${who('Primary', onCall.value.primary)}; ${who('Secondary', onCall.value.secondary)}` : unanswered('onCall', onCall),
    escalations.status === 'ok' ? `Open high-urgency escalations: ${escalations.value.length}` : unanswered('escalations', escalations),
    // Each on a line of its own, with its PagerDuty page.
    ...(escalations.status === 'ok' ? escalations.value : []).map(e => [`#${e.number}`, e.service, e.isAcknowledged ? '(acknowledged)' : '(triggered)', pageOf(e)].filter(Boolean).join(' ')),
  ].join('\n')
}

// /bridge-crew [on|off]: refresh and say what came back, or switch the panel.
async function bridgeCrew($: EngineInterface, pd: PagerDutyConfig | null, args: string): Promise<{ text: string }> {
  const action = args.trim().toLowerCase() || 'refresh'
  if (action === 'off') {
    await setFlag($, 'isOnCallOff', true)
    return { text: 'ON CALL panel off; no more PagerDuty lookups. "/bridge-crew on" brings it back.' }
  }
  if (action === 'on') await setFlag($, 'isOnCallOff', false)
  else if (action !== 'refresh') return { text: 'Use /bridge-crew to refresh, /bridge-crew off to hide the panel, or /bridge-crew on to show it.' }
  if (pd === null) return { text: 'The ON CALL panel needs PagerDuty schedule IDs: see "PagerDuty" in the bridge-theme README.' }
  if (flag('isOnCallOff')) return { text: 'The ON CALL panel is off. "/bridge-crew on" brings it back.' }

  // A command must answer within 10 seconds: say where things stand after 7.
  await Promise.race([read($, pd, PARTS, PATIENCE.command), $.clock.sleep(7_000)])
  return { text: report() }
}

export function registerCrew(on: On, pd: PagerDutyConfig | null): void {
  on('command.run', { command: 'bridge-crew' }, ($, e) => bridgeCrew($, pd, e.args))
}
