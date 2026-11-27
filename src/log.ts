/**
 * The flight log: an append-only Markdown file, one JSON record per line.
 *
 * Pure (Obsidian-free) so every data-safety rule is unit-testable:
 *
 *  - One record per line → Obsidian Sync's line merge can union two devices'
 *    appends without shredding anything.
 *  - Append-only → existing lines are never rewritten, reordered, or removed.
 *    The only transform ever applied to disk content is "add lines at the end".
 *  - Unparseable lines are counted and left exactly where they are.
 *  - Duplicate ids (Sync can double a line) collapse on read; first one wins.
 *  - Absent ≠ empty, and a blank disk read never replaces a known-good log.
 */

export const LOG_HEADER =
	"%% Brainstormer flight log. One record per line so Sync can merge devices safely. " +
	"Append-only: manage flights from the plugin, don't edit or reorder these lines. %%";

/** `void` is a tombstone: it hides a flight without removing any line. */
export type RecordType = "board" | "pause" | "resume" | "land" | "divert" | "note" | "void";

export interface BaseRecord {
	/** Unique per record. Endings use `end:<flightId>` so two devices ending the
	 * same flight collapse to one. */
	id: string;
	t: RecordType | string;
	/** Flight id this record belongs to. */
	f: string;
	/** ISO timestamp. */
	at: string;
	[k: string]: unknown;
}

export interface BoardRecord extends BaseRecord {
	t: "board";
	from: string;
	to: string;
	km: number;
	min: number;
	seat: string;
	tag?: string;
	task?: string;
	dev?: string;
	/** Aircraft id (src/perf.ts). Older records have none. */
	ac?: string;
	/** Weather id (src/perf.ts). */
	wx?: string;
	/** Cruise altitude, ft. */
	alt?: number;
	/** Flight plan: [phase, minutes, km] per leg, summing to `min` and `km`. */
	plan?: [string, number, number][];
}

export interface NoteRecord extends BaseRecord {
	t: "note";
	text: string;
}

export type LogRecord = BaseRecord;

export interface ParsedLog {
	records: LogRecord[];
	/** Non-blank lines that aren't the header and didn't parse. Preserved on disk. */
	badLines: number;
	/** Lines dropped as duplicates of an earlier id. */
	duplicates: number;
}

const SMART = /[“”„‟″]/g;

function isRecord(v: unknown): v is LogRecord {
	if (!v || typeof v !== "object" || Array.isArray(v)) return false;
	const r = v as Record<string, unknown>;
	return typeof r.id === "string" && typeof r.t === "string" && typeof r.f === "string" && typeof r.at === "string";
}

/** Parse one line. Tolerates a leading list marker and iOS smart quotes. */
export function parseLine(line: string): LogRecord | null {
	let s = line.trim();
	if (s.startsWith("- ") || s.startsWith("* ")) s = s.slice(2).trim();
	if (!s.startsWith("{") || !s.endsWith("}")) return null;
	for (const candidate of [s, s.replace(SMART, '"')]) {
		try {
			const v = JSON.parse(candidate);
			if (isRecord(v)) return v;
		} catch {
			/* try the repaired form */
		}
	}
	return null;
}

export function parseLog(text: string): ParsedLog {
	const records: LogRecord[] = [];
	const seen = new Set<string>();
	let badLines = 0;
	let duplicates = 0;
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line === LOG_HEADER || (line.startsWith("%%") && line.endsWith("%%"))) continue;
		const rec = parseLine(line);
		if (!rec) {
			badLines++;
			continue;
		}
		if (seen.has(rec.id)) {
			duplicates++;
			continue;
		}
		seen.add(rec.id);
		records.push(rec);
	}
	return { records, badLines, duplicates };
}

/** One line of JSON. Line/paragraph separators are escaped so a record can
 * never span two lines in any editor. */
export function serializeRecord(r: LogRecord): string {
	return JSON.stringify(r).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export interface AppendPlan {
	/** Full new file content, or null when there is nothing to write. */
	content: string | null;
	/** Ids written this time (new + re-added). */
	wrote: string[];
	/** True when disk was blank and the last good copy was restored first. */
	healed: boolean;
}

/**
 * Work out the new file content for appending `fresh` records.
 *
 *  - `disk` is the file's current content (null when the file does not exist).
 *  - `known` are records this device has already seen on disk this session.
 *    Any of them missing from disk now (Sync regression, not-yet-synced file)
 *    are appended again — additive only, never a removal.
 *  - `lastGood` is the last non-blank content read; if disk is now blank it is
 *    restored first, so a blank read can never become "everything cleared".
 *
 * The result always starts with `disk` byte-for-byte (unless disk was blank).
 */
export function planAppend(
	disk: string | null,
	fresh: LogRecord[],
	known: LogRecord[] = [],
	lastGood = "",
): AppendPlan {
	const blank = disk === null || disk.trim() === "";
	let base = disk ?? "";
	let healed = false;
	if (blank && lastGood.trim() !== "") {
		base = lastGood;
		healed = true;
	}
	const onDisk = new Set(parseLog(base).records.map((r) => r.id));
	const toWrite: LogRecord[] = [];
	const queued = new Set<string>();
	for (const r of [...known, ...fresh]) {
		if (onDisk.has(r.id) || queued.has(r.id)) continue;
		queued.add(r.id);
		toWrite.push(r);
	}
	if (!toWrite.length && !healed) return { content: null, wrote: [], healed };
	if (base.trim() === "") base = LOG_HEADER + "\n\n";
	else if (!base.endsWith("\n")) base += "\n";
	const content = base + toWrite.map((r) => serializeRecord(r) + "\n").join("");
	return { content, wrote: toWrite.map((r) => r.id), healed };
}

/** Short random id, collision-safe enough for a personal log. */
export function newId(prefix: string, rand: () => number = Math.random): string {
	let s = "";
	for (let i = 0; i < 10; i++) s += "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(rand() * 36)];
	return `${prefix}_${Date.now().toString(36)}${s}`;
}
