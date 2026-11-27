import type { BoardRecord, LogRecord } from "./log";
import type { PlanStep } from "./perf";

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
	ac?: string;
	wx?: string;
	alt?: number;
	/** Phase-by-phase plan, scaled to `min` minutes and `km`. */
	plan?: PlanStep[];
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
			ac: typeof r.ac === "string" ? r.ac : undefined,
			wx: typeof r.wx === "string" ? r.wx : undefined,
			alt: typeof r.alt === "number" ? r.alt : undefined,
			plan: readPlan(r.plan, r.min, r.km),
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

const PLAN_PHASES = new Set(["taxi", "takeoff", "climb", "cruise", "descent", "holding", "approach", "taxi-in"]);

/** Validate a stored plan and scale it to the flight's minutes and km, so a
 * hand-edited or rounded plan can never disagree with the timer. */
export function readPlan(v: unknown, min: number, km: number): PlanStep[] | undefined {
	if (!Array.isArray(v) || !v.length) return undefined;
	const steps: PlanStep[] = [];
	for (const s of v) {
		if (!Array.isArray(s) || !PLAN_PHASES.has(s[0]) || typeof s[1] !== "number" || typeof s[2] !== "number" || s[1] < 0 || s[2] < 0) return undefined;
		steps.push([s[0], s[1], s[2]] as PlanStep);
	}
	const tMin = steps.reduce((a, s) => a + s[1], 0);
	const tKm = steps.reduce((a, s) => a + s[2], 0);
	if (tMin <= 0) return undefined;
	return steps.map(([p, m, k]) => [p, (m / tMin) * min, tKm > 0 ? (k / tKm) * km : 0] as PlanStep);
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

/** Where along the plan the flight is: the current step and minutes into it. */
function planPosition(plan: PlanStep[], elapsedMin: number): { i: number; into: number } {
	let t = 0;
	for (let i = 0; i < plan.length; i++) {
		if (elapsedMin < t + plan[i][1]) return { i, into: elapsedMin - t };
		t += plan[i][1];
	}
	return { i: plan.length - 1, into: plan[plan.length - 1][1] };
}

/** Share of the route's distance covered (0..1). With a plan, the plane sits
 * at the gate while taxiing and holds position in a hold; without one, it
 * moves in step with time. */
export function routeProgress(f: Flight, now: number): number {
	if (!f.plan || f.km <= 0) return progress(f, now);
	const { i, into } = planPosition(f.plan, elapsedMs(f, now) / 60_000);
	let km = 0;
	for (let j = 0; j < i; j++) km += f.plan[j][2];
	const step = f.plan[i];
	if (step[1] > 0) km += step[2] * Math.min(1, into / step[1]);
	return Math.min(1, km / f.km);
}

/** Kilometres credited: the full route if landed, the share flown if diverted. */
export function kmFlown(f: Flight, now: number): number {
	if (f.outcome === "landed") return f.km;
	return f.km * routeProgress(f, now);
}

export type Phase =
	| "boarding"
	| "taxi"
	| "takeoff"
	| "climb"
	| "cruise"
	| "descent"
	| "holding"
	| "approach"
	| "taxi-in"
	| "paused"
	| "landed"
	| "diverted";

export function phase(f: Flight, now: number): Phase {
	if (f.outcome === "landed") return "landed";
	if (f.outcome === "diverted") return "diverted";
	if (isPaused(f)) return "paused";
	if (f.plan) return f.plan[planPosition(f.plan, elapsedMs(f, now) / 60_000).i][0];
	const p = progress(f, now);
	if (p < 0.005) return "boarding";
	if (p < 0.1) return "climb";
	if (p > 0.9) return "descent";
	return "cruise";
}
