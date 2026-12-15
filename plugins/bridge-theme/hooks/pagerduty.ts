// The ON CALL block: who is primary and secondary on call, and open
// high-urgency incidents, read through the user's own PagerDuty MCP server.
//
// Nothing account-specific lives here: the server name and schedule IDs come
// from the mod's options (settings.json `pluginConfigs`), and the sign-in stays
// with the MCP server: OAuth for the claude.ai PagerDuty connector.

import { LAYOUT } from './scene'

export type OnCall = { name: string; until?: string } // until: 'HH:MM' in UTC; left out when the shift ends later than was read
export type Escalation = { id: string; number: number; service: string; isAcknowledged: boolean }
// site: the account's PagerDuty web address, https://<account>.pagerduty.com, which only a schedule's reply carries.
export type OnCallPair = { primary?: OnCall; secondary?: OnCall; site?: string }

// Where one lookup stands: not answered yet, answered, the server not connected
// and why, or the lookup failed and why.
export type Reading<T> =
  | { status: 'acquiring' }
  | { status: 'ok'; value: T }
  | { status: 'offline'; message: string }
  | { status: 'failed'; message: string }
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
export type Call = (server: string, tool: string, args: Record<string, unknown>) => Promise<McpResult>

// The JSON a tool call answered with, or a throw when it failed or isn't JSON.
export function jsonOf(result: McpResult): unknown {
  const text = result.content?.find(c => c.type === 'text')?.text ?? ''
  if (result.isError) throw new Error(text.slice(0, 200) || 'the tool reported an error')
  // The app saves a reply past its size limit to a file and answers with a note saying so.
  if (text.includes('<persisted-output>')) throw new Error('the reply was too large for the app to hand back')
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

const hhmm = (ms: number) => {
  const t = new Date(ms)
  return `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`
}

type Shift = { user?: { summary?: string }; start?: string; end?: string }
type ScheduleReply = { html_url?: string; final_schedule?: { rendered_schedule_entries?: Shift[] } }

// The account's web address from a link PagerDuty gave, or undefined for anything else.
const siteOf = (url?: string) => /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.pagerduty\.com(?=\/|$)/i.exec(url ?? '')?.[0]

// An incident's page, or with no ID the account's list of open incidents.
export const incidentUrl = (site: string, id = '') => `${site}/incidents${id && `/${encodeURIComponent(id)}`}`

// How far ahead each schedule is read.
const LOOKAHEAD = 24 * 3_600_000

// Who is on a schedule now (nobody: no `who`), and the account's web address. It reads the
// schedule's final rota, which has overrides applied, so this is whoever is
// really carrying the pager. A sign-in with only schedule read access can do
// this; PagerDuty's on-call list needs a scope the claude.ai connector lacks.
async function onCallFor(call: Call, server: string, id: string, now: number): Promise<{ who?: OnCall; site?: string }> {
  if (!id) return {}
  const since = now - (now % 1000) // PagerDuty takes whole seconds
  const until = since + LOOKAHEAD
  const schedule = jsonOf(
    await call(server, 'browse_schedules', {
      request: { action: 'get', schedule_id: id, since: new Date(since).toISOString(), until: new Date(until).toISOString(), include: ['final_schedule'] },
    }),
  ) as ScheduleReply
  // Shifts come back in time order, so the first is the one running now,
  // unless nobody is on and it starts later.
  const site = siteOf(schedule.html_url)
  const shift = schedule.final_schedule?.rendered_schedule_entries?.[0]
  const start = Date.parse(shift?.start ?? '')
  if (!shift?.user?.summary || Number.isNaN(start) || start > now) return { site }
  // The reply cuts shifts off at `until`, so one that reaches it ends some time later.
  const end = Date.parse(shift.end ?? '')
  return { who: { name: shortName(shift.user.summary), until: end < until ? hhmm(end) : undefined }, site }
}

// Who is on call now for each schedule.
export async function fetchOnCall(call: Call, cfg: PagerDutyConfig, now: number): Promise<OnCallPair> {
  const [primary, secondary] = await Promise.all([cfg.primarySchedule, cfg.secondarySchedule].map(id => onCallFor(call, cfg.server, id, now)))
  return { primary: primary?.who, secondary: secondary?.who, site: primary?.site ?? secondary?.site }
}

type IncidentEntry = { id?: string; incident_number?: number; status?: string; service?: { summary?: string }; title?: string }

// Open (triggered or acknowledged) high-urgency incidents, newest first.
export async function fetchEscalations(call: Call, cfg: PagerDutyConfig): Promise<Escalation[]> {
  const incidents = responseOf(
    await call(cfg.server, 'browse_incidents', {
      request: { action: 'list', statuses: ['triggered', 'acknowledged'], urgencies: ['high'], request_scope: cfg.incidentScope, limit: 20 },
    }),
  ) as IncidentEntry[]
  return incidents.map(i => ({
    id: i.id ?? '',
    number: i.incident_number ?? 0,
    service: (i.service?.summary ?? i.title ?? 'UNKNOWN').toUpperCase(),
    isAcknowledged: i.status === 'acknowledged',
  }))
}

// A lookup that has no value yet, in a word.
export const WAITING = { acquiring: 'ACQUIRING', offline: 'NOT CONNECTED', failed: 'NO SIGNAL' } as const
export const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

// The SVG under the ON CALL heading: values right-aligned to the column's right
// edge, labels from its left. It must fit in LAYOUT.onCallHeight.
export function onCallSvg({ onCall, escalations }: Readings): string {
  const { colLeft: L, colRight: R } = LAYOUT
  let out = ''
  const row = (label: string, slot: 'primary' | 'secondary', y: number) => {
    out += `<text class="city" x="${L}" y="${y}">${label}</text>`
    const who = onCall.status === 'ok' ? onCall.value[slot] : undefined
    const name = onCall.status !== 'ok' ? WAITING[onCall.status] : who ? escape(cut(who.name, 14)) : '—'
    out += `<text class="who" x="${R}" y="${y}">${name}</text>`
    if (who?.until) out += `<text class="until" x="${R}" y="${y + 16}">UNTIL ${who.until} UTC</text>`
  }
  row('PRIMARY', 'primary', 30)
  row('SECONDARY', 'secondary', 76)

  if (escalations.status !== 'ok') {
    out += `<text class="sub" x="${R}" y="126" text-anchor="end">ESCALATIONS</text>`
    out += `<text class="clear" x="${R}" y="150">${WAITING[escalations.status]}</text>`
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
