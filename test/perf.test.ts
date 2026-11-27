import { describe, expect, it } from "vitest";
import { findAirport } from "../src/airports";
import { AIRCRAFT, autoAircraft, estimate, planMinutes, WEATHER } from "../src/perf";

const A = (c: string) => findAirport(c)!;

describe("estimate", () => {
	it("a short hop and a long flight get very different, realistic times", () => {
		const sea = estimate(A("BLI"), A("SEA"), "auto", "typical")!;
		const phx = estimate(A("BLI"), A("PHX"), "auto", "typical")!;
		expect(sea.blockMin).toBeGreaterThan(30);
		expect(sea.blockMin).toBeLessThan(60);
		expect(phx.blockMin).toBeGreaterThan(140);
		expect(phx.blockMin).toBeLessThan(210);
		expect(sea.aircraft.cls).toBe("turboprop");
		expect(sea.cruiseFt).toBeLessThan(20000);
	});
	it("matches typical scheduled times on known routes (±20%)", () => {
		const cases: [string, string, number][] = [
			["LHR", "CDG", 75], // ~1h15 scheduled
			["JFK", "LAX", 375], // westbound ~6h15
			["LAX", "JFK", 325], // eastbound ~5h25
			["LHR", "JFK", 480], // westbound ~8h
			["JFK", "LHR", 420], // eastbound ~7h
			["SYD", "MEL", 85],
			["SIN", "LHR", 800], // ~13h20
		];
		for (const [a, b, sched] of cases) {
			const e = estimate(A(a), A(b), "auto", "typical")!;
			expect(e, `${a}-${b}`).not.toBeNull();
			expect(Math.abs(e.blockMin - sched) / sched, `${a}-${b}: ${e.blockMin} vs ${sched}`).toBeLessThan(0.2);
		}
	});
	it("winds make eastbound faster than westbound; calm makes them equal", () => {
		const e = estimate(A("JFK"), A("LHR"), "b789", "typical")!;
		const w = estimate(A("LHR"), A("JFK"), "b789", "typical")!;
		expect(e.windKt).toBeGreaterThan(0);
		expect(w.windKt).toBeLessThan(0);
		expect(w.blockMin - e.blockMin).toBeGreaterThan(30);
		const ec = estimate(A("JFK"), A("LHR"), "b789", "calm")!;
		const wc = estimate(A("LHR"), A("JFK"), "b789", "calm")!;
		expect(Math.abs(ec.airMin - wc.airMin)).toBeLessThan(1);
	});
	it("bad weather adds time", () => {
		const base = estimate(A("BLI"), A("PHX"), "b38m", "typical")!.blockMin;
		for (const id of ["storms", "fog", "snow"]) expect(estimate(A("BLI"), A("PHX"), "b38m", id)!.blockMin).toBeGreaterThan(base + 10);
	});
	it("a slower aircraft takes longer; an out-of-range aircraft can't fly it", () => {
		expect(estimate(A("SEA"), A("PDX"), "atr72", "calm")!.blockMin).toBeGreaterThan(estimate(A("SEA"), A("PDX"), "e175", "calm")!.blockMin - 1);
		expect(estimate(A("SEA"), A("PHX"), "atr72", "calm")).toBeNull();
		expect(estimate(A("JFK"), A("SIN"), "b38m", "calm")).toBeNull();
	});
	it("the plan adds up to the block time and covers the whole route", () => {
		for (const [a, b] of [["BLI", "SEA"], ["BLI", "PHX"], ["JFK", "HKG"]]) {
			const e = estimate(A(a), A(b), "auto", "storms")!;
			expect(Math.abs(planMinutes(e.plan) - e.blockMin)).toBeLessThan(5);
			const km = e.plan.reduce((s, p) => s + p[2], 0);
			expect(Math.abs(km - e.km)).toBeLessThan(1);
		}
	});
	it("auto picks bigger aircraft for longer routes, all within range", () => {
		for (const km of [100, 800, 3000, 9000, 13000, 17000]) expect(autoAircraft(km).rangeKm).toBeGreaterThanOrEqual(km);
		expect(AIRCRAFT.length).toBeGreaterThan(8);
		expect(WEATHER.length).toBeGreaterThan(4);
	});
});
