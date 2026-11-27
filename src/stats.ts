import { EARTH_CIRCUMFERENCE_KM } from "./geo";
import { elapsedMs, kmFlown, type Flight } from "./flights";

export interface Tier {
	name: string;
	km: number;
	motto: string;
	/** CSS class suffix for the card art. */
	art: string;
}

/** Card tiers by lifetime kilometres. All computed from the log — nothing
 * about progress is stored, so nothing about it can be lost. */
export const TIERS: Tier[] = [
	{ name: "Paper Plane", km: 0, motto: "Every flight starts with a fold.", art: "paper" },
	{ name: "Kite", km: 1_000, motto: "Held steady by the wind you face.", art: "kite" },
	{ name: "Glider", km: 5_000, motto: "Quiet lift, long distance.", art: "glider" },
	{ name: "Biplane", km: 15_000, motto: "Two wings, one direction.", art: "biplane" },
	{ name: "Circumnavigator", km: EARTH_CIRCUMFERENCE_KM, motto: "Once around, and counting.", art: "globe" },
	{ name: "Jet Stream", km: 100_000, motto: "Riding the fast air.", art: "jet" },
	{ name: "Stratosphere", km: 200_000, motto: "Above the weather.", art: "strato" },
	{ name: "Lunar", km: 384_400, motto: "You've flown to the Moon.", art: "lunar" },
];

export interface TierStatus {
	current: Tier;
	next?: Tier;
	toNextKm: number;
	/** 0..1 progress from current tier to next. */
	pct: number;
}

export function tierFor(km: number): TierStatus {
	let i = 0;
	while (i + 1 < TIERS.length && km >= TIERS[i + 1].km) i++;
	const current = TIERS[i];
	const next = TIERS[i + 1];
	if (!next) return { current, toNextKm: 0, pct: 1 };
	return { current, next, toNextKm: next.km - km, pct: (km - current.km) / (next.km - current.km) };
}

export interface Totals {
	flights: number;
	landed: number;
	diverted: number;
	km: number;
	focusMin: number;
	aroundEarth: number;
	airports: number;
	countries: number;
	longest?: Flight;
	byTag: { tag: string; min: number }[];
	firstAt?: number;
	/** Consecutive days (ending today or yesterday) with at least one landing. */
	streakDays: number;
}

export function totals(
	flights: Flight[],
	now: number,
	countryOf: (iata: string) => string | undefined = () => undefined,
): Totals {
	let km = 0;
	let focus = 0;
	let landed = 0;
	let diverted = 0;
	let longest: Flight | undefined;
	const airports = new Set<string>();
	const countries = new Set<string>();
	const tags = new Map<string, number>();
	const days = new Set<string>();
	for (const f of flights) {
		const min = elapsedMs(f, now) / 60_000;
		km += kmFlown(f, now);
		focus += min;
		const tag = f.tag || "Untagged";
		tags.set(tag, (tags.get(tag) ?? 0) + min);
		if (f.outcome === "landed") {
			landed++;
			airports.add(f.from).add(f.to);
			for (const c of [countryOf(f.from), countryOf(f.to)]) if (c) countries.add(c);
			if (!longest || f.km > longest.km) longest = f;
			if (f.endedAt) days.add(dayKey(f.endedAt));
		} else if (f.outcome === "diverted") diverted++;
	}
	return {
		flights: flights.length,
		landed,
		diverted,
		km,
		focusMin: focus,
		aroundEarth: km / EARTH_CIRCUMFERENCE_KM,
		airports: airports.size,
		countries: countries.size,
		longest,
		byTag: [...tags.entries()].map(([tag, min]) => ({ tag, min })).sort((a, b) => b.min - a.min),
		firstAt: flights[0]?.boardedAt,
		streakDays: streak(days, now),
	};
}

export function dayKey(t: number): string {
	const d = new Date(t);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function streak(days: Set<string>, now: number): number {
	const DAY = 86_400_000;
	let t = now;
	if (!days.has(dayKey(t))) t -= DAY; // today not flown yet doesn't break it
	let n = 0;
	while (days.has(dayKey(t))) {
		n++;
		t -= DAY;
	}
	return n;
}

/**
 * Where the traveller is now. A landed flight leaves you at its destination; a
 * diverted one returns you to where it departed. Before any flight, you're home.
 */
export function currentAirport(flights: Flight[], home: string): string | undefined {
	for (let i = flights.length - 1; i >= 0; i--) {
		const f = flights[i];
		if (f.outcome === "landed") return f.to;
		if (f.outcome === "diverted") return f.from;
	}
	return home || undefined;
}

/** The destination of the last landed flight. */
export function lastLanding(flights: Flight[]): string | undefined {
	for (let i = flights.length - 1; i >= 0; i--) if (flights[i].outcome === "landed") return flights[i].to;
	return undefined;
}
