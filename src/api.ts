import { findAirport } from "./airports";
import { currentFlight, dueAt, isPaused, phase, progress, remainingMs, type Flight, type Phase } from "./flights";
import { currentAirport } from "./stats";

/**
 * Read-only status other plugins (e.g. a dashboard card) can show. Reach it as
 * `app.plugins.plugins["brainstormer"].api` and check `version` first.
 *
 * Snapshots are plain objects computed on demand; nothing here writes. To act,
 * call `openBook()` / `openDeck()`, which go through the plugin's own UI.
 */
export interface BrainstormerApi {
	version: 1;
	/** The flight in progress, or null when on the ground. */
	activeFlight(): FlightStatus | null;
	/** Where the next flight departs from (null before a home airport is set). */
	location(): PlaceStatus | null;
	/** Called whenever flights change (board, pause, land, Sync). Returns an unsubscribe. */
	onChange(cb: () => void): () => void;
	openBook(): void;
	openDeck(): void;
	/** Draw the globe (the flight in progress, or where you are with your recent
	 * legs) as an SVG into `el`, replacing its contents. Returns false if there's
	 * nothing to show (no home airport yet). Added in 0.5.0; check it exists. */
	renderGlobe?(el: HTMLElement, size: number): boolean;
}

export interface PlaceStatus {
	iata: string;
	city: string;
	country: string;
}

export interface FlightStatus {
	id: string;
	from: PlaceStatus;
	to: PlaceStatus;
	minutes: number;
	km: number;
	tag?: string;
	task?: string;
	boardedAt: number;
	/** Expected landing time (ms epoch), null while paused. */
	dueAt: number | null;
	remainingMs: number;
	/** 0..1 */
	progress: number;
	paused: boolean;
	phase: Phase;
}

export function place(iata: string): PlaceStatus {
	const a = findAirport(iata);
	return { iata, city: a?.city ?? iata, country: a?.country ?? "" };
}

export function flightStatus(f: Flight, now: number): FlightStatus {
	return {
		id: f.id,
		from: place(f.from),
		to: place(f.to),
		minutes: f.min,
		km: f.km,
		tag: f.tag,
		task: f.task,
		boardedAt: f.boardedAt,
		dueAt: dueAt(f, now),
		remainingMs: remainingMs(f, now),
		progress: progress(f, now),
		paused: isPaused(f),
		phase: phase(f, now),
	};
}

export function activeStatus(flights: Flight[], now: number): FlightStatus | null {
	const f = currentFlight(flights);
	return f ? flightStatus(f, now) : null;
}

export function locationStatus(flights: Flight[], home: string): PlaceStatus | null {
	const code = currentAirport(flights, home);
	return code ? place(code) : null;
}
