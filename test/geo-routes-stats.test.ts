import { describe, expect, it } from "vitest";
import { bearing, distanceKm, interpolate } from "../src/geo";
import { allAirports, findAirport, searchAirports } from "../src/airports";
import { destinationsFor, searchRoutes } from "../src/routes";
import { tierFor, totals, TIERS, lastLanding, currentAirport } from "../src/stats";
import { reduceFlights } from "../src/flights";
import type { LogRecord } from "../src/log";

describe("geo", () => {
	const lhr = findAirport("LHR")!;
	const cdg = findAirport("cdg")!;
	it("matches a known great-circle distance", () => {
		expect(distanceKm(lhr, cdg)).toBeGreaterThan(340);
		expect(distanceKm(lhr, cdg)).toBeLessThan(352);
	});
	it("interpolates endpoints and stays on the route", () => {
		expect(interpolate(lhr, cdg, 0).lat).toBeCloseTo(lhr.lat, 6);
		expect(interpolate(lhr, cdg, 1).lon).toBeCloseTo(cdg.lon, 6);
		const mid = interpolate(lhr, cdg, 0.5);
		expect(distanceKm(lhr, mid) + distanceKm(mid, cdg)).toBeCloseTo(distanceKm(lhr, cdg), 3);
	});
	it("bears roughly south-east from London to Paris", () => {
		const b = bearing(lhr, cdg);
		expect(b).toBeGreaterThan(120);
		expect(b).toBeLessThan(170);
	});
});

describe("airports", () => {
	it("has thousands of airports with unique codes", () => {
		const all = allAirports();
		expect(all.length).toBeGreaterThan(3000);
		expect(new Set(all.map((a) => a.iata)).size).toBe(all.length);
	});
	it("searches by code first, then city", () => {
		expect(searchAirports("ams")[0].iata).toBe("AMS");
		expect(searchAirports("tokyo").some((a) => a.iata === "HND")).toBe(true);
	});
});

describe("destinationsFor", () => {
	const from = findAirport("LHR")!;
	const q = { minutes: 120, tolerance: 0.15, includeMedium: true, limit: 12, aircraft: "auto", weather: "typical" };
	it("offers routes whose estimated flight time fits, shortest first", () => {
		const opts = destinationsFor(from, allAirports(), q);
		expect(opts).toHaveLength(12);
		for (const o of opts) expect(Math.abs(o.minutes - 120)).toBeLessThanOrEqual(18);
		for (let i = 1; i < opts.length; i++) expect(opts[i].minutes).toBeGreaterThanOrEqual(opts[i - 1].minutes);
	});
	it("always offers something, even for tiny or huge sessions", () => {
		expect(destinationsFor(from, allAirports(), { ...q, minutes: 5 }).length).toBeGreaterThan(0);
		expect(destinationsFor(from, allAirports(), { ...q, minutes: 1100 }).length).toBeGreaterThan(0);
	});
	it("never offers the origin or a same-city hop, and respects aircraft range", () => {
		for (const o of destinationsFor(from, allAirports(), { ...q, minutes: 5 })) expect(o.km).toBeGreaterThanOrEqual(30);
		for (const o of destinationsFor(from, allAirports(), { ...q, minutes: 600, aircraft: "atr72" })) expect(o.km).toBeLessThanOrEqual(1500);
	});
});

describe("searchRoutes", () => {
	it("lists matches by flight time from where you are, nearest first", () => {
		const from = findAirport("BLI")!;
		const r = searchRoutes(from, allAirports(), (a) => a.country === "US" && a.large, "auto", "typical", 10);
		expect(r[0].minutes).toBeLessThan(60);
		for (let i = 1; i < r.length; i++) expect(r[i].minutes).toBeGreaterThanOrEqual(r[i - 1].minutes);
		const sea = r.find((o) => o.to.iata === "SEA");
		expect(sea).toBeDefined();
	});
});

describe("stats", () => {
	it("walks the tiers by kilometres", () => {
		expect(tierFor(0).current.name).toBe(TIERS[0].name);
		const mid = tierFor(3_000);
		expect(mid.current.km).toBe(1_000);
		expect(mid.toNextKm).toBe(2_000);
		expect(mid.pct).toBeCloseTo(0.5);
		expect(tierFor(10_000_000).next).toBeUndefined();
	});
	it("totals landed and diverted flights", () => {
		const recs: LogRecord[] = [
			{ id: "a", t: "board", f: "a", at: "2026-11-26T10:00:00Z", from: "LHR", to: "CDG", km: 348, min: 30, seat: "1A", tag: "Writing" },
			{ id: "end:a", t: "land", f: "a", at: "2026-11-26T10:30:00Z" },
			{ id: "b", t: "board", f: "b", at: "2026-11-27T10:00:00Z", from: "CDG", to: "JFK", km: 5800, min: 60, seat: "2B" },
			{ id: "end:b", t: "divert", f: "b", at: "2026-11-27T10:30:00Z" },
		];
		const flights = reduceFlights(recs);
		const t = totals(flights, Date.parse("2026-11-27T12:00:00Z"), (c) => findAirport(c)?.country);
		expect(t.landed).toBe(1);
		expect(t.diverted).toBe(1);
		expect(t.km).toBeCloseTo(348 + 2900);
		expect(t.focusMin).toBeCloseTo(60);
		expect(t.countries).toBe(2);
		expect(t.longest?.id).toBe("a");
		expect(lastLanding(flights)).toBe("CDG");
	});
});

describe("currentAirport (continuous journey)", () => {
	const recs = (...xs: [string, string, string, "land" | "divert" | null][]): LogRecord[] =>
		xs.flatMap(([id, from, to, end], i) => {
			const at = `2026-11-0${i + 1}T10:00:00Z`;
			const b: LogRecord = { id, t: "board", f: id, at, from, to, km: 300, min: 30, seat: "1A" };
			return end ? [b, { id: `end:${id}`, t: end, f: id, at: `2026-11-0${i + 1}T10:30:00Z` }] : [b];
		});
	it("starts at home before any flight", () => {
		expect(currentAirport([], "LHR")).toBe("LHR");
		expect(currentAirport([], "")).toBeUndefined();
	});
	it("follows each landing, ignoring home", () => {
		const f = reduceFlights(recs(["a", "LHR", "CDG", "land"], ["b", "CDG", "AMS", "land"]));
		expect(currentAirport(f, "LHR")).toBe("AMS");
	});
	it("a diverted flight returns you to where it departed", () => {
		const f = reduceFlights(recs(["a", "LHR", "CDG", "land"], ["b", "CDG", "JFK", "divert"]));
		expect(currentAirport(f, "LHR")).toBe("CDG");
	});
	it("skips the active flight and voided flights", () => {
		const r = recs(["a", "LHR", "CDG", "land"], ["b", "CDG", "AMS", "land"], ["c", "AMS", "FRA", null]);
		r.push({ id: "void:b", t: "void", f: "b", at: "2026-11-05T00:00:00Z" });
		expect(currentAirport(reduceFlights(r), "LHR")).toBe("CDG");
	});
});
