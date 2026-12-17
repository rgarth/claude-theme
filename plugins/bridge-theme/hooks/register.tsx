// Bridge Theme: a sci-fi starship console for the Claude desktop and mobile
// apps. This file wires the features together; each lives in its own module:
//   looks.ts        the chat's pastel and red-alert looks
//   backdrop.ts     the console drawing behind the chat (generated scene.ts)
//   band.ts         the rail above the message box
//   alert.ts        red alert
//   flags.ts        low power and the on-call switch, kept between sessions
//   clocks-pane.tsx the world clocks and /star-date
//   crew.ts         the PagerDuty ON CALL block and /bridge-crew
//   confab.ts       the Google Calendar NEXT CONFAB block and /next-confab
//   ops.tsx         the OPS panel: every switch in one place, and /bridge-ops
//   lit.ts          how a control on the rail lights under the pointer

import type { Register } from 'claude-code'

import { RED_ALERT_COMMAND, isRedAlert, registerRedAlert, setRedAlert } from './alert'
import { backdropAt } from './backdrop'
import { BAND_HEIGHT, band } from './band'
import { DELTA_SIZE, delta } from './delta'
import { DEFAULT_CLOCKS, parseClocks } from './clocks'
import { STAR_DATE_COMMAND, clocksPanel, loadClocks, registerClocksPane } from './clocks-pane'
import { CONFAB_COMMAND, confabPanel, registerConfab, startConfab } from './confab'
import { CREW_COMMAND, crewConfig, escalationLinks, onCallPanel, registerCrew, startCrew } from './crew'
import { flag, loadFlags, setFlag } from './flags'
import { LIT_TEXT, litBox } from './lit'
import { applyLook, unpaintedWarning } from './looks'
import { OPS_COMMAND, openOps, registerOps } from './ops'
import { PALETTES } from './scene'

const LOW_POWER_COMMAND = { name: 'lowpower', description: 'Switch the bridge backdrop between warp (animated) and impulse (frozen, low power)' }

// Each feature's slash command, defined beside its handler in the feature's
// own module. Handlers match on the name written out, so `claude plugin
// validate` can see them; commands.test.ts checks every listed command answers.
export const COMMANDS = [OPS_COMMAND, RED_ALERT_COMMAND, LOW_POWER_COMMAND, STAR_DATE_COMMAND, CONFAB_COMMAND, CREW_COMMAND]

export const register: Register = (on, options) => {
  const option = (key: string, fallback = '') => {
    const v = options[key]
    return typeof v === 'string' && v.trim() ? v.trim() : fallback
  }
  const pd = crewConfig(option)
  const calendar = option('calendarServer')
  const defaultClocks = parseClocks(option('clocks', DEFAULT_CLOCKS))

  on('session.start', async ($, e, next) => {
    // What the person chose last time, before anything is drawn.
    await Promise.all([loadFlags($), loadClocks($, defaultClocks.clocks)])
    await applyLook($, false) // red alert lasts one session, so a session starts pastel
    if (unpaintedWarning !== undefined) $.ui.toast(unpaintedWarning)
    if (defaultClocks.problems.length > 0) $.ui.toast(`bridge-theme clocks: ${defaultClocks.problems.join('; ')}`)

    // Redraw the backdrop on each new minute so the clocks stay current.
    const now = await $.clock.now()
    $.clock.after(60_000 - (now % 60_000) + 250, () => {
      $.ui.invalidate('ui.render')
      $.clock.every(60_000, () => $.ui.invalidate('ui.render'))
    })

    await Promise.all(COMMANDS.map(command => $.command.register(command)))
    startConfab($, calendar)
    if (pd !== null) startCrew($, pd)
    return next(e)
  })

  registerRedAlert(on)
  registerClocksPane(on, defaultClocks.clocks)
  registerConfab(on, calendar)
  registerCrew(on, pd)
  registerOps(on, { pd, calendar })

  on('command.run', { command: 'lowpower' }, async $ => {
    const isLowPower = !flag('isLowPower')
    await setFlag($, 'isLowPower', isLowPower)
    return { text: isLowPower ? 'Impulse power: backdrop animations frozen.' : 'Warp power: backdrop animations running.' }
  })

  // The rail above the message box: the ship's number and a line across the
  // whole width as its top border, then a row split in two under it: on the
  // left, any open escalations as links to PagerDuty; on the right, the red
  // alert and power toggles and the OPS button, marked with the insignia. Each lights under the pointer (lit.ts), which
  // is how it says it can be pressed.
  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => {
    if ((e.surface !== 'desktop' && e.surface !== 'mobile') || e.props.hasSurvey) return next(e)
    const { Box, Button, Link, Svg, Text } = $.ui.resolve(e)
    const isRed = isRedAlert()
    const isLowPower = flag('isLowPower')
    const palette = isRed ? PALETTES.red : PALETTES.pastel
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" alignItems="center">
          <Text color={palette.o} weight="bold">NCC-1701 </Text>
          <Box flexGrow={1}>
            <Svg source={band(palette.o)} alt="A console rail across the top, fading out at its right end" height={BAND_HEIGHT} />
          </Box>
        </Box>
        <Box flexDirection="row" alignItems="center">
          <Box flexDirection="row" flexWrap="nowrap" overflow="hidden" alignItems="center" width="50%" flexShrink={1} justifyContent="flex-start">
            {escalationLinks(pd).map((esc, i) => {
              const color = { new: palette.co, ack: palette.pe, more: palette.pw }[esc.kind]
              return (
                <Box {...litBox(`esc-${i}`, color)} flexShrink={0}>
                  <Text color={color} weight="bold" wrap="truncate-end" hover={LIT_TEXT}>
                    <Link href={esc.href} label={esc.label} />
                  </Text>
                </Box>
              )
            })}
          </Box>
          <Box flexDirection="row" alignItems="center" width="50%" flexShrink={1} justifyContent="flex-end">
            <Box {...litBox('red-alert')}>
              <Button key="red-alert" plain dimColor={!isRed} hover={LIT_TEXT} onPress={() => setRedAlert($, !isRed)}>
                {isRed ? '▲ STAND DOWN' : '▲ RED ALERT'}
              </Button>
            </Box>
            <Box {...litBox('power')}>
              <Button key="power" plain dimColor={!isLowPower} hover={LIT_TEXT} onPress={() => setFlag($, 'isLowPower', !isLowPower)}>
                {isLowPower ? '◐ IMPULSE' : '● WARP'}
              </Button>
            </Box>
            <Box {...litBox('ops')}>
              <Svg source={delta(palette.o)} alt="Insignia" width={DELTA_SIZE} height={DELTA_SIZE} />
              <Button key="ops" plain hover={LIT_TEXT} onPress={() => openOps($)}>
                {' OPS'}
              </Button>
            </Box>
          </Box>
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'mobile') return next(e)
    const { Svg } = $.ui.resolve(e)
    const now = await $.clock.now()
    const source = backdropAt(now, {
      clocks: clocksPanel(),
      confab: confabPanel(now),
      onCall: onCallPanel(pd),
      isLowPower: flag('isLowPower'),
      isRedAlert: isRedAlert(),
    })
    return <Svg source={source} alt="Pitch-black console with flat pastel rails, world clocks, the next meeting, on-call status and a minute dial" isInteractive />
  })
}
