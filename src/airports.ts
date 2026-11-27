import { AIRPORTS_RAW } from "./data/airports";
import type { LatLon } from "./geo";

export interface Airport extends LatLon {
	iata: string;
	city: string;
	name: string;
	country: string;
	large: boolean;
}

let cache: Airport[] | null = null;
let byCode: Map<string, Airport> | null = null;

/** Parse a raw table (one `IATA|City|Name|CC|lat|lon|L/M` per line). Exposed for tests. */
export function parseAirports(raw: string): Airport[] {
	const out: Airport[] = [];
	for (const line of raw.split("\n")) {
		const p = line.split("|");
		if (p.length < 7) continue;
		const lat = Number(p[4]);
		const lon = Number(p[5]);
		if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
		out.push({ iata: p[0], city: p[1], name: p[2], country: p[3], lat, lon, large: p[6] === "L" });
	}
	return out;
}

export function allAirports(): Airport[] {
	if (!cache) cache = parseAirports(AIRPORTS_RAW);
	return cache;
}

export function findAirport(code: string | undefined | null): Airport | undefined {
	if (!code) return undefined;
	if (!byCode) byCode = new Map(allAirports().map((a) => [a.iata, a]));
	return byCode.get(code.trim().toUpperCase());
}

/** Case-insensitive search by code, city, or name. Exact code match first. */
export function searchAirports(query: string, limit = 30): Airport[] {
	const q = query.trim().toLowerCase();
	if (!q) return allAirports().filter((a) => a.large).slice(0, limit);
	const exact: Airport[] = [];
	const starts: Airport[] = [];
	const contains: Airport[] = [];
	for (const a of allAirports()) {
		const code = a.iata.toLowerCase();
		const city = a.city.toLowerCase();
		if (code === q) exact.push(a);
		else if (city.startsWith(q) || code.startsWith(q)) starts.push(a);
		else if (city.includes(q) || a.name.toLowerCase().includes(q)) contains.push(a);
	}
	const rank = (x: Airport, y: Airport) => Number(y.large) - Number(x.large);
	return [...exact, ...starts.sort(rank), ...contains.sort(rank)].slice(0, limit);
}
