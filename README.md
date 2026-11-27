# Brainstormer

Focus sessions as flights, for Obsidian. Choose how long you want to focus. Pick a
real destination that's that far away, board, and fly there while you work.
Your flights add up to miles, cards, and a trip around the world.

Works on desktop and iPhone/iPad.

## Install (BRAT)

1. Install **BRAT** from Community plugins and enable it.
2. *BRAT: Add a beta plugin for testing* → `SilentNinja06/brainstormer.obs`.
3. Enable **Brainstormer** in Community plugins.

BRAT installs the latest GitHub release and updates it when a new one is published.
To also get pre-releases (`x.y.z-beta.n`), turn on beta versions for it in BRAT.

## Using it

- **Book a flight**: ribbon plane icon, or the command *Brainstormer: Book a flight*.
  Choose a duration, pick a destination (or shuffle, or search for a specific one),
  tag what you're working on, and board.
- **Flight deck**: a globe that follows your plane, a countdown, and Pause, Note and
  Divert (end early, credited for the distance flown).
- **Logbook**: your card tier, total distance, times around the Earth, streak,
  focus by tag, and every flight with its boarding pass and notes.

The timer runs on the wall clock. If you close Obsidian mid-flight, the flight keeps
going and lands on time. Open it later and it's there. A flight started on one device
shows on the others through Sync.

## Blocking distractions (iOS / macOS Shortcuts)

Obsidian plugins can't block apps or set a Focus mode, but Shortcuts can.

1. In Shortcuts, make a shortcut called **Board flight** that:
   - *Set Focus*: turn **Do Not Disturb** (or your own Focus) **On**
   - *Start Timer* for **Shortcut Input** minutes (lock-screen countdown and an alarm at landing)
2. Make a shortcut called **Land flight**: *Set Focus*: turn it **Off**.
3. In Brainstormer settings, put those names in *On boarding / On landing, run Shortcut*.

Or start flights from Shortcuts, the Lock Screen or the Action button with a URL:

```
obsidian://brainstormer?action=board&min=45&tag=Writing&source=shortcut
obsidian://brainstormer?action=book&min=25
obsidian://brainstormer?action=deck
obsidian://brainstormer?action=logbook
```

`action=board` picks a destination that fits automatically (add `&to=CDG` to choose).
`source=shortcut` stops it calling your board Shortcut back.

## For other plugins

Brainstormer exposes a read-only status API (MERIDIAN Dashboard's Flights card uses it):

```ts
const api = app.plugins.plugins["brainstormer"]?.api; // check api.version === 1
api.activeFlight();   // { from, to, remainingMs, progress, dueAt, paused, phase, … } | null
api.location();       // { iata, city, country } | null
api.onChange(cb);     // returns an unsubscribe function
api.openBook(); api.openDeck();
```

See `src/api.ts`.

## Your data

Every flight event is one line in `Brainstormer/Flight log.md` (configurable). The file
is a normal note, so it syncs, and it's append-only. Removing a flight adds a `void`
line rather than deleting anything. Please don't hand-edit or reorder the lines.

## Credits

- Airports: [OurAirports](https://ourairports.com/data/) (public domain).
  Regenerate with `pnpm airports path/to/airports.csv`.
- Coastlines: Natural Earth via [world-atlas](https://github.com/topojson/world-atlas).
- Maps: [d3-geo](https://github.com/d3/d3-geo).

## Releasing

```
pnpm version:bump 0.2.0      # manifest.json, package.json, versions.json
git commit -am "Release 0.2.0" && git push
```

When `manifest.json` on the default branch has a version with no release yet, the
release workflow tests and builds, then creates the tag (the bare version, with no "v")
and a release with `main.js`, `manifest.json` and `styles.css`. A version like
`0.2.0-beta.1` is published as a pre-release. Pushing a matching tag by hand, or
running the workflow from the Actions tab, also works. Existing releases are never
overwritten.

## Development

```
pnpm install
pnpm dev          # watch build → main.js
pnpm test
pnpm typecheck
pnpm build && pnpm check:mobile
pnpm preview      # then open preview/index.html?view=deck in a browser
```
