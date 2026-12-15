// Switches the person flips that are kept between sessions in the mod's store:
// low power, and which of the right column's blocks are drawn.
// Read with flag(); change only with setFlag(), which also redraws and saves.

import type { EngineInterface } from 'claude-code'

const FLAGS = ['isLowPower', 'isStardateOff', 'isOnCallOff', 'isConfabOn'] as const
export type Flag = (typeof FLAGS)[number]

// The calendar is read only once the person asks: NEXT CONFAB starts off.
const flags: Record<Flag, boolean> = { isLowPower: false, isStardateOff: false, isOnCallOff: false, isConfabOn: false }

export function flag(name: Flag): boolean {
  return flags[name]
}

export async function loadFlags($: EngineInterface): Promise<void> {
  const kept = await Promise.all(FLAGS.map(name => $.store.get(name)))
  FLAGS.forEach((name, i) => (flags[name] = kept[i] === true))
}

export async function setFlag($: EngineInterface, name: Flag, value: boolean): Promise<void> {
  flags[name] = value
  $.ui.invalidate('ui.render')
  await $.store.set(name, value)
}
