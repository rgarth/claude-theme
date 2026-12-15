// The OPS panel: every switch the console has, in one place. Opened from the
// rail's OPS button or /bridge-ops; each row is a station with its status and
// one button that changes it. The slash commands do the same things.

import type { EngineInterface, Register } from 'claude-code'

import { isRedAlert, setRedAlert } from './alert'
import { openClocksPane } from './clocks-pane'
import { switchConfab } from './confab'
import { switchCrew } from './crew'
import { flag, setFlag } from './flags'
import type { PagerDutyConfig } from './pagerduty'

type On = Parameters<Register>[0]
type Sources = { pd: PagerDutyConfig | null; calendar: string }
// One row: what the station is called on the console, what it is in plain
// words, how it stands, and the order that changes it.
type Station = { key: string; name: string; what: string; isOn: boolean; status: string; change?: { order: string; give: () => Promise<void> } }

export const OPS_COMMAND = { name: 'bridge-ops', description: 'Open the OPS panel: switch the STARDATE, NEXT CONFAB and BRIDGE CREW blocks, red alert and engine power' }

const PANE = 'bridge-ops'

export async function openOps($: EngineInterface): Promise<void> {
  await $.ui.open({ id: PANE, title: 'Ops', focus: true, closeOnEscape: true })
}

// A block of the backdrop: ONLINE while it is drawn.
const block = (key: string, name: string, what: string, isOn: boolean, set: (isOn: boolean) => Promise<void>): Station => ({
  key,
  name,
  what,
  isOn,
  status: isOn ? 'ONLINE' : 'OFFLINE',
  change: { order: isOn ? 'TAKE OFFLINE' : 'BRING ONLINE', give: () => set(!isOn) },
})

function stations($: EngineInterface, { pd, calendar }: Sources): Station[] {
  const isRed = isRedAlert()
  const isLowPower = flag('isLowPower')
  return [
    block('stardate', 'STARDATE', 'World clocks', !flag('isStardateOff'), isOn => setFlag($, 'isStardateOff', !isOn)),
    block('confab', 'NEXT CONFAB', 'Your next meeting, from Google Calendar', flag('isConfabOn'), isOn => switchConfab($, calendar, isOn)),
    pd === null
      ? { key: 'crew', name: 'BRIDGE CREW', what: 'On call, from PagerDuty: set your schedule IDs first', isOn: false, status: 'NO SCHEDULES' }
      : block('crew', 'BRIDGE CREW', 'On call and escalations, from PagerDuty', !flag('isOnCallOff'), isOn => switchCrew($, pd, isOn)),
    { key: 'red-alert', name: 'RED ALERT', what: 'Klaxon and a red console', isOn: isRed, status: isRed ? 'SOUNDING' : 'ALL CLEAR', change: { order: isRed ? 'STAND DOWN' : 'SOUND', give: () => setRedAlert($, !isRed) } },
    { key: 'engines', name: 'ENGINES', what: 'Backdrop animation', isOn: !isLowPower, status: isLowPower ? 'IMPULSE' : 'WARP', change: { order: isLowPower ? 'GO TO WARP' : 'DROP TO IMPULSE', give: () => setFlag($, 'isLowPower', !isLowPower) } },
  ]
}

export function registerOps(on: On, sources: Sources): void {
  on('command.run', { command: 'bridge-ops' }, async $ => {
    await openOps($)
    return { text: 'OPS panel opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          {stations($, sources).map(s => (
            <Box flexDirection="row" gap={1} alignItems="center">
              <Text bold>{s.name}</Text>
              <Text dimColor>{s.what}</Text>
              <Box flexGrow={1} />
              <Text color={s.isOn ? 'success' : undefined} dimColor={!s.isOn}>
                {s.isOn ? '●' : '○'} {s.status}
              </Text>
              {s.change !== undefined && <Button key={s.key} label={s.change.order} onPress={s.change.give} />}
            </Box>
          ))}
        </Box>
        <Box flexDirection="row" gap={2}>
          <Button key="clocks" label="SET CLOCKS" onPress={() => openClocksPane($)} />
          <Button key="done" variant="primary" label="DISMISSED" onPress={() => $.ui.close({ id: PANE })} />
        </Box>
      </Box>
    )
  })
}
