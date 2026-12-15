// Connects an MCP server by the name in the mod's options, on either kind of
// session.
//
// A claude.ai connector is listed as `claude.ai <Name>` in a CLI session. The
// desktop app lists it under an ID instead, one that differs per person and
// changes over time (anthropics/claude-code#92787), so the ID is never
// configured or kept: it is read by the connector's name from the app's own
// list of the session's connectors, each time.

import type { EngineInterface } from 'claude-code'

import { jsonOf } from './pagerduty'

type Link = Awaited<ReturnType<EngineInterface['mcp']['connect']>>

const CLAUDE_AI = 'claude.ai '
// The desktop app's own server, and its tool that lists the session's connectors.
const APP = { server: 'ccd_connectors', tool: 'session_connectors_status' }

type Listed = { name?: string; id?: string; kind?: string; status?: string }

export async function connectByName($: EngineInterface, server: string): Promise<Link> {
  const link = await $.mcp.connect(server)
  if (link.isConnected || link.reason !== 'unlisted' || !server.startsWith(CLAUDE_AI)) return link

  const name = server.slice(CLAUDE_AI.length).trim()
  // The engine's answer stands, with what the app said about the name added.
  const unlisted = (app: string): Link => ({ ...link, message: `${link.message} The desktop app, asked for a connector named "${name}", ${app}.` })
  let listed: Listed[]
  try {
    listed = (jsonOf(await $.mcp.call(APP.server, APP.tool, {})) as { servers?: Listed[] }).servers ?? []
  } catch (error) {
    return unlisted(`didn't answer (${String(error).slice(0, 200)})`) // as in a CLI session, which has no such app
  }
  const connectors = listed.filter(s => s.kind === 'connector' && s.id)
  const named = connectors.filter(s => s.name?.trim().toLowerCase() === name.toLowerCase())
  const found = named[0]
  // None at all is a session whose connectors haven't joined yet, not a wrong name.
  if (found?.id === undefined) return unlisted(connectors.length ? `lists ${connectors.map(s => s.name).join(', ')}` : "lists no connectors yet: they join a little after a session opens")

  const refused = (reason: 'auth' | 'disabled' | 'failed', why: string): Link => ({
    isConnected: false,
    reason,
    message: `The claude.ai connector "${found.name}" ${why}.`,
  })
  // Two of one name: picking either would be a guess, and waiting won't settle it.
  if (named.length > 1) return refused('disabled', `is listed ${named.length} times; rename one so the name is unique`)
  if (found.status === 'connected') return { isConnected: true, server: found.id }
  if (found.status === 'needs_auth') return refused('auth', 'needs you to sign in again, in the connector settings')
  if (found.status === 'disabled') return refused('disabled', 'is switched off for this session; switch it on from the + menu')
  return refused('failed', `hasn't connected yet (${found.status ?? 'no status'})`) // may still be joining
}

// A server joins the session a moment after it starts, and until it has the
// engine doesn't list it. A lookup gives it this long: at session start, and
// within the 10 seconds a command has to answer in.
export const PATIENCE = { sessionStart: 4 * 60_000, command: 5_000 }
const ASK_AGAIN_EVERY = 1_000

// How the server's connection stands, asked again while it may still be
// joining the session and `patience` ms haven't passed. Signed out or switched
// off is an answer already.
export async function connectionTo($: EngineInterface, server: string, patience: number): Promise<Link> {
  for (let waited = 0; ; waited += ASK_AGAIN_EVERY) {
    const link = await connectByName($, server)
    const mayStillJoin = !link.isConnected && (link.reason === 'unlisted' || link.reason === 'failed')
    if (!mayStillJoin || waited >= patience) return link
    await $.clock.sleep(ASK_AGAIN_EVERY)
  }
}
