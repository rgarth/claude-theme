# Bridge Theme

A sci-fi starship console theme for the Claude desktop and mobile apps. It's always dark, and the terminal and editors aren't themed.

## Commands

- **`/red-alert`**, or the **▲ RED ALERT** button above the message box, sounds a klaxon and turns the whole console red until you stand down.
- **`/lowpower`**, or the **WARP / IMPULSE** button above the message box, freezes the backdrop animations to save CPU. The clocks keep updating. The setting is remembered.
- **`/star-date`** opens a pane for editing the world clocks.
- **`/bridge-crew`** refreshes the PagerDuty panel. **`/bridge-crew off`** hides it and stops all PagerDuty lookups; **`/bridge-crew on`** brings it back.

## Clocks

The clocks default to Sydney, Bangalore, San Francisco and UTC. Type `/star-date` to add, remove and reorder them; the backdrop updates as you go and the list is remembered. To set the starting list instead, set `clocks` in `~/.claude/settings.json` to a comma-separated list of time zones, each optionally labelled:

```json
"pluginConfigs": {
  "bridge-theme": {
    "options": {
      "clocks": "Home=Europe/London, America/New_York, Asia/Tokyo, UTC"
    }
  }
}
```

Time zones are IANA names such as `Europe/London`. Without a label, the city part of the name is used. Up to 8 fit, and the rest of the column moves down to make room. Unknown zones are skipped, with a notice when the session starts.

## PagerDuty panel

The right-hand column can show the primary and secondary on-call and any open high-urgency incidents. It reads them through **your own PagerDuty MCP server**, so no token lives in this plugin.

It's off until you give it schedule IDs. If you don't use PagerDuty, do nothing: the panel stays hidden and nothing is called.

To turn it on:

1. **Connect PagerDuty with OAuth.** Add the PagerDuty connector in claude.ai's connector settings and sign in. `/mcp` then lists it as `claude.ai PagerDuty`. Don't paste a PagerDuty API token into an MCP server's config: it sits there in plain text and never expires.
2. **Add your schedule IDs** to `~/.claude/settings.json`:

```json
"pluginConfigs": {
  "bridge-theme": {
    "options": {
      "primarySchedule": "P1ABCDE",
      "secondarySchedule": "P2FGHIJ",
      "incidentScope": "teams"
    }
  }
}
```

- **`primarySchedule` and `secondarySchedule`** are the schedule IDs, which are in each schedule's PagerDuty URL.
- **`incidentScope`** is `teams`, `all` or `assigned`.
- **`pagerdutyServer`** is only needed if your PagerDuty server has another name. Set it to the name `/mcp` shows; the default is `claude.ai PagerDuty`.

The desktop app lists a claude.ai connector under an ID that changes, not under its name. Leave the option as `claude.ai PagerDuty` (or `claude.ai` and whatever your connector is called): the theme asks the app for the connector of that name each time it looks, so the ID never goes in your settings.

If you load the plugin from a folder, the key is `bridge-theme@inline`. On-call is checked every 15 minutes and incidents every 5.

The panel needs read access to schedules and incidents only. The end of a shift is shown when it's within the next 24 hours.

## Editing the backdrop

`hooks/scene.ts` is generated. Edit `scripts/gen-scene.cjs`, then run `node scripts/gen-scene.cjs hooks/scene.ts`. The klaxon is synthesised by `node scripts/gen-klaxon.cjs sounds/klaxon.wav`.

## License

MIT. `hooks/make-colors.js` and `hooks/make-colors.d.ts` are copied from Claude Code's plugin-authoring kit and aren't covered by it.
