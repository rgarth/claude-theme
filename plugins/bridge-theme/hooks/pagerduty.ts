// The ON CALL block: who is primary and secondary on call, and open
// high-urgency incidents, read through the user's own PagerDuty MCP server.
//
// Nothing account-specific lives here: the server name and schedule IDs come
// from the mod's options (settings.json `pluginConfigs`), and the sign-in stays
// with the MCP server: OAuth for the claude.ai PagerDuty connector.

import { LAYOUT } from './scene'

export type OnCall = { name: string; until: string } // until: 'HH:MM' in UTC, or '' when the shift ends later than was read
export type Escalation = { number: number; service: string; isAcknowledged: boolean }
export type OnCallPair = { primary?: OnCall; secondary?: OnCall }

// Where one lookup stands: not answered yet, answered, or failed and why.
export type Reading<T> = { status: 'acquiring' } | { status: 'ok'; value: T } | { status: 'failed'; message: string }
export const ACQUIRING = { status: 'acquiring' } as const

// The two lookups the ON CALL block shows, each on its own.
export type Readings = { onCall: Reading<OnCallPair>; escalations: Reading<Escalation[]> }

export type PagerDutyConfig = {
  server: string
  primarySchedule: string
  secondarySchedule: string
  incidentScope: 'teams' | 'all' | 'assigned'
}

// What an MCP tool call returns: content blocks, the first holding JSON text.
type McpResult = { content?: readonly { type: string; text?: string }[]; isError?: boolean }
type Call = (server: string, tool: string, args: Record<string, unknown>) => Promise<McpResult>

// The JSON a tool call answered with, or a throw when it failed or isn't JSON.
function jsonOf(result: McpResult): unknown {
  const text = result.content?.find(c => c.type === 'text')?.text ?? ''
  if (result.isError) throw new Error(text.slice(0, 200) || 'the tool reported an error')
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch {
    const kinds = (result.content ?? []).map(c => c.type).join(',') || 'none'
    throw new Error(`unexpected reply (content: ${kinds}): ${text.slice(0, 160)}`)
  }
}

// A list action's rows.
function responseOf(result: McpResult): unknown[] {
  const json = jsonOf(result) as { response?: unknown }
  return Array.isArray(json.response) ? json.response : []
}

// "Ada Lovelace" -> "ADA L."; keeps the panel narrow.
export function shortName(full: string): string {
  const parts = full.trim().split(/\s+/)
  const first = (parts[0] ?? '').toUpperCase()
  const last = parts.length > 1 ? ` ${(parts[parts.length - 1] ?? '').charAt(0).toUpperCase()}.` : ''
  return first + last
}

const hhmm = (iso: string) => {
  const t = new Date(iso)
  return Number.isNaN(t.getTime()) ? '' : `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`
}

type ScheduleReply = { final_schedule?: { rendered_schedule_entries?: { user?: { summary?: string }; start?: string; end?: string }[] } }

// How far ahead each schedule is read. The reply cuts shifts off at this
// window's end, so a shift still running then has no known end to show.
const LOOKAHEAD = 24 * 3_600_000
const utc = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`

// Who is on a schedule now, or undefined when nobody is. It reads the
// schedule's final rota, which has overrides applied, so this is whoever is
// really carrying the pager. A sign-in with only schedule read access can do
// this; PagerDuty's on-call list needs a scope the claude.ai connector lacks.
async function onCallFor(call: Call, cfg: PagerDutyConfig, id: string, now: number): Promise<OnCall | undefined> {
  if (!id) return undefined
  const windowEnd = now + LOOKAHEAD
  const schedule = jsonOf(
    await call(cfg.server, 'browse_schedules', {
      request: { action: 'get', schedule_id: id, since: utc(now), until: utc(windowEnd), include: ['final_schedule'] },
    }),
  ) as ScheduleReply
  // Shifts come back in time order, starting at the window's start when one covers it.
  const shift = schedule.final_schedule?.rendered_schedule_entries?.[0]
  if (!shift?.user?.summary || !(Date.parse(shift.start ?? '') <= now)) return undefined
  const end = Date.parse(shift.end ?? '')
  return { name: shortName(shift.user.summary), until: end < windowEnd - 1000 ? hhmm(shift.end ?? '') : '' }
}

// Who is on call now for each schedule.
export async function fetchOnCall(call: Call, cfg: PagerDutyConfig, now: number): Promise<OnCallPair> {
  const [primary, secondary] = await Promise.all([
    onCallFor(call, cfg, cfg.primarySchedule, now),
    onCallFor(call, cfg, cfg.secondarySchedule, now),
  ])
  return { primary, secondary }
}

type IncidentEntry = { incident_number?: number; status?: string; service?: { summary?: string }; title?: string }

// Open (triggered or acknowledged) high-urgency incidents, newest first.
export async function fetchEscalations(call: Call, cfg: PagerDutyConfig): Promise<Escalation[]> {
  const incidents = responseOf(
    await call(cfg.server, 'browse_incidents', {
      request: { action: 'list', statuses: ['triggered', 'acknowledged'], urgencies: ['high'], request_scope: cfg.incidentScope, limit: 20 },
    }),
  ) as IncidentEntry[]
  return incidents.map(i => ({
    number: i.incident_number ?? 0,
    service: (i.service?.summary ?? i.title ?? 'UNKNOWN').toUpperCase(),
    isAcknowledged: i.status === 'acknowledged',
  }))
}

// A lookup that has no value yet, in a word: ACQUIRING while waiting, NOT
// CONNECTED when the MCP server never came up in this session, NO SIGNAL for
// any other failure.
const waiting = (r: { status: 'acquiring' } | { status: 'failed'; message: string }) =>
  r.status === 'acquiring' ? 'ACQUIRING' : r.message.includes('no connected MCP tool') ? 'NOT CONNECTED' : 'NO SIGNAL'
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

// The SVG under the ON CALL heading: values right-aligned to the column's right
// edge, labels from its left. It must fit in LAYOUT.onCallHeight.
export function onCallSvg({ onCall, escalations }: Readings): string {
  const { colLeft: L, colRight: R } = LAYOUT
  let out = ''
  const row = (label: string, slot: keyof OnCallPair, y: number) => {
    out += `<text class="city" x="${L}" y="${y}">${label}</text>`
    const who = onCall.status === 'ok' ? onCall.value[slot] : undefined
    const name = onCall.status !== 'ok' ? waiting(onCall) : who ? escape(cut(who.name, 14)) : '—'
    out += `<text class="who" x="${R}" y="${y}">${name}</text>`
    if (who?.until) out += `<text class="until" x="${R}" y="${y + 16}">UNTIL ${who.until} UTC</text>`
  }
  row('PRIMARY', 'primary', 30)
  row('SECONDARY', 'secondary', 76)

  if (escalations.status !== 'ok') {
    out += `<text class="sub" x="${R}" y="126" text-anchor="end">ESCALATIONS</text>`
    out += `<text class="clear" x="${R}" y="150">${waiting(escalations)}</text>`
    return out
  }
  const all = escalations.value
  out += `<text class="sub" x="${R}" y="126" text-anchor="end">ESCALATIONS${all.length ? ` ${all.length}` : ''}</text>`
  if (all.length === 0) {
    out += `<text class="clear" x="${R}" y="150">ALL CLEAR</text>`
  } else {
    const shown = all.length > 3 ? all.slice(0, 2) : all
    shown.forEach((e, i) => {
      const cls = e.isAcknowledged ? 'esc esc-ack' : 'esc esc-new'
      out += `<text class="${cls}" x="${L}" y="${150 + i * 20}">#${e.number}  ${escape(cut(e.service, 15))}</text>`
    })
    if (all.length > 3) out += `<text class="clear" x="${R}" y="190">+${all.length - 2} MORE</text>`
  }
  return out
}
