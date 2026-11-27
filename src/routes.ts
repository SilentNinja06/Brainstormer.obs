import type { Airport } from "./airports";
import { distanceKm } from "./geo";
import { estimate, type Estimate } from "./perf";

export interface RouteOption {
	to: Airport;
	km: number;
	/** Estimated gate-to-gate minutes. */
	minutes: number;
	est: Estimate;
	/** How far this route's time is from the requested minutes. */
	offMin: number;
}

export interface RouteQuery {
	/** Target focus length; routes near it are offered. */
	minutes: number;
	/** Accept routes within this fraction of the target time (0.15 = ±15%). */
	tolerance: number;
	includeMedium: boolean;
	limit: number;
	/** Aircraft id, or "auto" for a typical type per route. */
	aircraft: string;
	weather: string;
}

/** Estimate one route, or null if the aircraft can't fly it. */
export function routeTo(from: Airport, to: Airport, aircraft: string, weather: string, target = 0): RouteOption | null {
	const est = estimate(from, to, aircraft, weather);
	if (!est) return null;
	const minutes = Math.round(est.blockMin);
	return { to, km: est.km, minutes, est, offMin: Math.abs(minutes - target) };
}

/**
 * Destinations whose estimated flight time fits the focus length, listed
 * closest (shortest) first. Routes inside the tolerance are preferred; if too
 * few fit, the nearest-fitting others fill the list so there's always a choice.
 */
export function destinationsFor(from: Airport, airports: Airport[], q: RouteQuery): RouteOption[] {
	// Cheap distance pre-filter so we only run the full estimate near the target:
	// no airliner averages more than ~950 km/h gate to gate, or less than ~150.
	const maxKm = (q.minutes / 60) * 950 * (1 + q.tolerance) + 200;
	const opts: RouteOption[] = [];
	for (const a of airports) {
		if (a.iata === from.iata) continue;
		if (!q.includeMedium && !a.large) continue;
		const km = distanceKm(from, a);
		if (km < 30 || km > maxKm) continue; // same metro area is not a flight
		const o = routeTo(from, a, q.aircraft, q.weather, q.minutes);
		if (o) opts.push(o);
	}
	const within = (o: RouteOption) => o.offMin <= q.minutes * q.tolerance;
	const inside = opts.filter(within).sort((x, y) => Number(y.to.large) - Number(x.to.large) || x.offMin - y.offMin);
	let picked = inside.slice(0, q.limit);
	if (picked.length < q.limit) {
		const outside = opts.filter((o) => !within(o)).sort((x, y) => x.offMin - y.offMin);
		picked = [...picked, ...outside.slice(0, q.limit - picked.length)];
	}
	return byTime(picked);
}

/** Every reachable airport matching a search, closest (shortest flight) first. */
export function searchRoutes(from: Airport, airports: Airport[], match: (a: Airport) => boolean, aircraft: string, weather: string, limit = 40): RouteOption[] {
	const near = airports
		.filter((a) => a.iata !== from.iata && match(a))
		.map((a) => ({ a, km: distanceKm(from, a) }))
		.filter((x) => x.km >= 30)
		.sort((x, y) => x.km - y.km);
	const out: RouteOption[] = [];
	for (const { a } of near) {
		const o = routeTo(from, a, aircraft, weather);
		if (o) out.push(o);
		if (out.length >= limit) break;
	}
	return byTime(out);
}

export function byTime(opts: RouteOption[]): RouteOption[] {
	return [...opts].sort((x, y) => x.minutes - y.minutes || x.km - y.km);
}

/** Uniform random pick among the offered routes. */
export function shuffleRoute(options: RouteOption[], rand: () => number = Math.random): RouteOption | undefined {
	if (!options.length) return undefined;
	return options[Math.floor(rand() * options.length)];
}
