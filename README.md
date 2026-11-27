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
- **Realistic flight times**: each route is flown phase by phase (taxi, take-off,
  climb, cruise, descent, approach, taxi-in) for the chosen aircraft and weather.
  Short hops stay low and slow, and the jet stream speeds you up eastbound and slows
  you down westbound. Bellingham → Seattle is about 40 minutes on a Dash 8;
  Bellingham → Phoenix is about 2h 40m on a 737 MAX. Destinations are listed by flight
  time from where you are, shortest first.
- **Aircraft**: Automatic (what an airline would typically fly on that route), or pick
  one of 12 types from the ATR 72 to the A350-900ULR. Routes beyond the aircraft's
  range aren't offered.
- **Weather**: calm, typical winds, strong jet stream, thunderstorms (re-routing and
  holding), fog (low-visibility taxi and holding), or snow (de-icing).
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

`action=board` picks a destination whose flight time is closest to `min` (add `&to=CDG`
to choose, `&aircraft=b38m` or `&weather=storms` to override your defaults).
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

## How flight times are estimated

`src/perf.ts` builds a flight plan for each route:

- **Cruise level** is the aircraft's typical cruise altitude, lowered on short routes
  so the climb and descent fit.
- **Climb, cruise and descent** use the aircraft's typical climb and descent rates and
  speeds. Cruise speed is lower at lower altitudes.
- **Winds aloft** are a westerly jet stream, strongest at 30–60° latitude, with light
  easterlies in the tropics. Its along-track component changes your ground speed.
- **Taxi** times depend on airport size. Weather adds holding, de-icing, slower taxi,
  or storm re-routing.

Performance figures are rounded typical values from manufacturers' public
specifications. Certified flight-manual tables aren't public. Against real schedules,
estimates land within about 20% (e.g. JFK→LHR 6h 08m, LHR→JFK 7h 42m).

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
