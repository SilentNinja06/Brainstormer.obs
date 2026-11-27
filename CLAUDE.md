# Brainstormer — standing rules

Obsidian plugin: focus sessions as flights. Runs on desktop and iOS.

## Data safety (non-negotiable)

The flight log (`Brainstormer/Flight log.md` by default) is the only durable store.

- **Append-only.** Existing lines are never rewritten, reordered or removed. All
  writes go through `planAppend` in `src/log.ts`, which only adds lines at the end.
- **One record per line** (JSON), so Obsidian Sync's line merge can union devices.
- **Absent ≠ empty, unreadable ≠ empty.** A failed or blank read never leads to a
  write that drops anything. A catch block never writes.
- **Never create an empty file.** The log is created only with a real record in it.
- **Deleting is a record** (`t: "void"`), never a line removal.
- New records go to a pending queue (plugin data) before disk, so nothing is lost
  while the log is unreadable or not yet synced.
- Progress (miles, tiers, stats) is always computed from the log, never stored.
- `data.json` holds settings and the pending queue only. It is not a backup.
- Any change to the record format needs a golden-file test in `test/fixtures/`.
  Unknown record kinds and fields must survive a read.

## Other rules

- No real names or personal details in code, tests, fixtures or docs. Use placeholders.
- No model identifiers in commits, PRs or code.
- Keep the bundle mobile-safe: no Node built-ins (`pnpm check:mobile`).

## Done means

`pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm check:mobile` all pass.
For UI changes, `pnpm preview` and open `preview/index.html?view=book|pass|deck|landed|logbook`.
