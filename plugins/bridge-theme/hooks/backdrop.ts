// Fills in the generated backdrop (scene.ts) for one moment. The drawing
// marks the five places it changes; see scripts/gen-scene.cjs.

import { clockShift, clocksSvg } from './clocks'
import type { Clock } from './clocks'
import { LAYOUT, SCENE, WRAP_SECONDS } from './scene'

export type BackdropState = {
  // Each of the right column's blocks, or null to leave it out and close the gap:
  // the STARDATE block's clocks, and the SVG for the NEXT CONFAB and ON CALL blocks.
  clocks: readonly Clock[] | null
  confab: string | null
  onCall: string | null
  isLowPower: boolean
  isRedAlert: boolean
}

export function backdropAt(now: number, state: BackdropState): string {
  const classes = [
    state.isRedAlert && 'red-alert',
    state.isLowPower && 'low-power',
    state.clocks === null && 'no-stardate',
    state.confab === null && 'no-confab',
    state.onCall === null && 'no-oncall',
  ]
    .filter(Boolean)
    .join(' ')
  // How far each block under the clocks moves, in pixels: down for more clocks
  // than the column was laid out for, up into the place of each block left out above it.
  const confabY = state.clocks === null ? -LAYOUT.stardateHeight : clockShift(state.clocks.length)
  const onCallY = confabY - (state.confab === null ? LAYOUT.confabHeight : 0)
  const lowerY = onCallY - (state.onCall === null ? LAYOUT.onCallHeight : 0)
  // Seconds since the epoch, wrapped (a whole number of minutes, so the minute
  // dial stays on the real second hand): every animation is told the time, so
  // a redraw carries on instead of restarting.
  const seconds = ((now / 1000) % WRAP_SECONDS).toFixed(2)
  return SCENE
    .replace('{{classes}}', classes)
    .replace('{{vars}}', `--t: ${seconds}; --confab-y: ${confabY}px; --oncall-y: ${onCallY}px; --lower-y: ${lowerY}px;`)
    .replace('<!-- clocks -->', state.clocks === null ? '' : clocksSvg(now, state.clocks))
    .replace('<!-- confab -->', state.confab ?? '')
    .replace('<!-- oncall -->', state.onCall ?? '')
}
