import type { Airport } from "./airports";
import { distanceKm } from "./geo";

export interface RouteOption {
	to: Airport;
	km: number;
	/** How far this route's flying time is from the requested minutes. */
	offMin: number;
}

export interface RouteQuery {
	minutes: number;
	cruiseKmh: number;
	/** Accept routes within this fraction of the target distance (0.15 = ±15%). */
	tolerance: number;
	includeMedium: boolean;
	limit: number;
}

export function targetKm(minutes: number, cruiseKmh: number): number {
	return (minutes / 60) * cruiseKmh;
}

export function minutesForKm(km: number, cruiseKmh: number): number {
	return (km / cruiseKmh) * 60;
}

/**
 * Destinations whose distance from `from` best matches the focus length.
 * Routes inside the tolerance come first (large airports ahead of medium ones
 * at equal fit); if too few fit, the nearest-fitting others fill the list so
 * there is always something to pick.
 */
export function destinationsFor(from: Airport, airports: Airport[], q: RouteQuery): RouteOption[] {
	const target = targetKm(q.minutes, q.cruiseKmh);
	const opts: RouteOption[] = [];
	for (const a of airports) {
		if (a.iata === from.iata) continue;
		if (!q.includeMedium && !a.large) continue;
		const km = distanceKm(from, a);
		if (km < 30) continue; // same metro area — not a flight
		opts.push({ to: a, km, offMin: Math.abs(minutesForKm(km, q.cruiseKmh) - q.minutes) });
	}
	const within = (o: RouteOption) => Math.abs(o.km - target) <= target * q.tolerance;
	// Inside the window every route fits, so favour recognisable (large) airports.
	const inside = opts.filter(within).sort((x, y) => Number(y.to.large) - Number(x.to.large) || x.offMin - y.offMin);
	if (inside.length >= q.limit) return inside.slice(0, q.limit);
	const outside = opts.filter((o) => !within(o)).sort((x, y) => x.offMin - y.offMin);
	return [...inside, ...outside].slice(0, q.limit);
}

/** Uniform random pick among routes inside the tolerance (or the best few). */
export function shuffleRoute(options: RouteOption[], rand: () => number = Math.random): RouteOption | undefined {
	if (!options.length) return undefined;
	return options[Math.floor(rand() * options.length)];
}
