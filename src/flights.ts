import type { BoardRecord, LogRecord } from "./log";

export type Outcome = "active" | "landed" | "diverted";

export interface Pause {
	start: number;
	end?: number;
}

export interface Flight {
	id: string;
	from: string;
	to: string;
	km: number;
	/** Planned focus minutes. */
	min: number;
	seat: string;
	tag?: string;
	task?: string;
	dev?: string;
	boardedAt: number;
	pauses: Pause[];
	endedAt?: number;
	outcome: Outcome;
	notes: { at: number; text: string }[];
}

const ms = (iso: string) => {
	const n = Date.parse(iso);
	return Number.isFinite(n) ? n : NaN;
};

function isBoard(r: LogRecord): r is BoardRecord {
	return (
		r.t === "board" &&
		typeof r.from === "string" &&
		typeof r.to === "string" &&
		typeof r.km === "number" &&
		typeof r.min === "number" &&
		r.min > 0
	);
}

/** Fold the record stream into flights, oldest first. Records for unknown
 * flights or with bad timestamps are ignored (but stay on disk). */
export function reduceFlights(records: LogRecord[]): Flight[] {
	const flights = new Map<string, Flight>();
	for (const r of records) {
		if (!isBoard(r)) continue;
		const at = ms(r.at);
		if (!Number.isFinite(at) || flights.has(r.f)) continue;
		flights.set(r.f, {
			id: r.f,
			from: r.from,
			to: r.to,
			km: r.km,
			min: r.min,
			seat: typeof r.seat === "string" ? r.seat : "",
			tag: typeof r.tag === "string" ? r.tag : undefined,
			task: typeof r.task === "string" ? r.task : undefined,
			dev: typeof r.dev === "string" ? r.dev : undefined,
			boardedAt: at,
			pauses: [],
			outcome: "active",
			notes: [],
		});
	}
	// Apply events in time order so pause/resume pairs line up regardless of
	// which device wrote them or where Sync placed the line.
	const events = records
		.filter((r) => r.t !== "board" && flights.has(r.f) && Number.isFinite(ms(r.at)))
		.sort((a, b) => ms(a.at) - ms(b.at));
	for (const r of events) {
		const f = flights.get(r.f)!;
		const at = Math.max(ms(r.at), f.boardedAt);
		if (r.t === "void") continue;
		if (r.t === "note") {
			if (typeof r.text === "string" && r.text.trim()) f.notes.push({ at, text: r.text });
			continue;
		}
		if (f.outcome !== "active") continue;
		const open = f.pauses[f.pauses.length - 1];
		if (r.t === "pause") {
			if (!open || open.end !== undefined) f.pauses.push({ start: at });
		} else if (r.t === "resume") {
			if (open && open.end === undefined) open.end = at;
		} else if (r.t === "land" || r.t === "divert") {
			if (open && open.end === undefined) open.end = at;
			f.endedAt = at;
			f.outcome = r.t === "land" ? "landed" : "diverted";
		}
	}
	for (const r of records) if (r.t === "void") flights.delete(r.f);
	return [...flights.values()].sort((a, b) => a.boardedAt - b.boardedAt);
}

export const durationMs = (f: Flight) => f.min * 60_000;

export function pausedMs(f: Flight, now: number): number {
	let total = 0;
	for (const p of f.pauses) total += Math.max(0, (p.end ?? Math.min(now, f.endedAt ?? now)) - p.start);
	return total;
}

export function isPaused(f: Flight): boolean {
	const p = f.pauses[f.pauses.length - 1];
	return f.outcome === "active" && !!p && p.end === undefined;
}

/** Focused time so far — wall-clock based, so it survives the app being
 * suspended, killed, or the flight being viewed from another device. */
export function elapsedMs(f: Flight, now: number): number {
	const end = f.endedAt ?? now;
	return Math.max(0, Math.min(end - f.boardedAt - pausedMs(f, now), durationMs(f)));
}

export function progress(f: Flight, now: number): number {
	return Math.min(1, elapsedMs(f, now) / durationMs(f));
}

export function remainingMs(f: Flight, now: number): number {
	return Math.max(0, durationMs(f) - elapsedMs(f, now));
}

/** When an active, unpaused flight reaches its destination (ms epoch). */
export function dueAt(f: Flight, now: number): number | null {
	if (f.outcome !== "active" || isPaused(f)) return null;
	return f.boardedAt + durationMs(f) + pausedMs(f, now);
}

/** Active flights whose time is up and should be landed. */
export function overdue(flights: Flight[], now: number): { flight: Flight; at: number }[] {
	const out: { flight: Flight; at: number }[] = [];
	for (const f of flights) {
		const due = dueAt(f, now);
		if (due !== null && due <= now) out.push({ flight: f, at: due });
	}
	return out;
}

/** The flight to show on the deck: the most recently boarded active one. */
export function currentFlight(flights: Flight[]): Flight | undefined {
	for (let i = flights.length - 1; i >= 0; i--) if (flights[i].outcome === "active") return flights[i];
	return undefined;
}

/** Kilometres credited: the full route if landed, the share flown if diverted. */
export function kmFlown(f: Flight, now: number): number {
	if (f.outcome === "landed") return f.km;
	return f.km * progress(f, now);
}

export type Phase = "boarding" | "climb" | "cruise" | "descent" | "paused" | "landed" | "diverted";

export function phase(f: Flight, now: number): Phase {
	if (f.outcome === "landed") return "landed";
	if (f.outcome === "diverted") return "diverted";
	if (isPaused(f)) return "paused";
	const p = progress(f, now);
	if (p < 0.005) return "boarding";
	if (p < 0.1) return "climb";
	if (p > 0.9) return "descent";
	return "cruise";
}
