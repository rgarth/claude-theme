// What can be clicked says so under the pointer: it inverts, its colour
// becoming the ground behind it and its words turning black. At rest it reads
// as the console's text, so the rail stays quiet.
//
// No border: one would round the corners, but it makes the control a row
// taller above and below, and the rail's controls are meant to stay thin.
//
// The surface does this by itself from the props below; no hook runs.

import type { BoxProps, Color, TextHoverProps } from 'claude-code'

// The words of a lit control, for the Button or Text inside litBox's Box.
export const LIT_TEXT: TextHoverProps = { color: '#000000' }

// The props of the Box around one control: a little room either side, filled
// with `color` under the pointer (the theme's text colour unless the control
// has one of its own).
export function litBox(key: string, color: Color = 'text'): BoxProps {
  return { key: `lit-${key}`, paddingX: 1, hover: { backgroundColor: color } }
}
