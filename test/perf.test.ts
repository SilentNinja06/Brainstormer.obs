import { describe, expect, it } from "vitest";
import { findAirport } from "../src/airports";
import { AIRCRAFT, autoAircraft, casToMach, casToTas, estimate, estimateRange, planMinutes, speedOfSound, WEATHER } from "../src/perf";
import { BENCHMARK } from "./fixtures/benchmark";

const A = (c: string) => findAirport(c)!;

describe("estimate", () => {
	it("a short hop and a long flight get very different, realistic times", () => {
		const sea = estimate(A("BLI"), A("SEA"), "auto", "typical")!;
		const phx = estimate(A("BLI"), A("PHX"), "auto", "typical")!;
		expect(sea.blockMin).toBeGreaterThan(30);
		expect(sea.blockMin).toBeLessThan(60);
		expect(phx.blockMin).toBeGreaterThan(140);
		expect(phx.blockMin).toBeLessThan(210);
		expect(sea.aircraft.cls).toBe("turboprop"); // regional airport: a Dash 8, not a jet
		expect(sea.cruiseFt).toBeLessThan(20000);
	});
	it("matches typical scheduled block times across a 46-route benchmark", () => {
		let sum = 0;
		let worst = 0;
		for (const [a, b, sched] of BENCHMARK) {
			const e = estimate(A(a), A(b), "auto", "typical", { month: 3 });
			expect(e, `${a}-${b}`).not.toBeNull();
			const err = Math.abs(e!.blockMin - sched) / sched;
			sum += err;
			worst = Math.max(worst, err);
		}
		expect(sum / BENCHMARK.length).toBeLessThan(0.045); // mean absolute error (currently ~3.3%)
		expect(worst).toBeLessThan(0.13); // worst single route (currently ~10.6%)
	});
	it("winter jet streams make the eastbound Atlantic faster than in summer", () => {
		const jan = estimate(A("JFK"), A("LHR"), "b789", "typical", { month: 0 })!;
		const jul = estimate(A("JFK"), A("LHR"), "b789", "typical", { month: 6 })!;
		expect(jan.blockMin).toBeLessThan(jul.blockMin - 5);
	});
	it("gives a likely range around the estimate", () => {
		const e = estimate(A("BLI"), A("PHX"), "auto", "typical")!;
		const [lo, hi] = estimateRange(A("BLI"), A("PHX"), "auto", "typical")!;
		expect(lo).toBeLessThanOrEqual(e.blockMin);
		expect(hi).toBeGreaterThan(e.blockMin);
		expect(hi - lo).toBeLessThan(e.blockMin * 0.3);
	});
	it("the standard atmosphere conversions match textbook values", () => {
		expect(speedOfSound(0)).toBeCloseTo(661.5, 0);
		expect(speedOfSound(40000)).toBeCloseTo(573.6, 0);
		expect(casToTas(250, 10000)).toBeGreaterThan(285);
		expect(casToTas(250, 10000)).toBeLessThan(295);
		expect(casToMach(280, 35000)).toBeCloseTo(0.82, 1);
	});
	it("winds make eastbound faster than westbound; calm makes them equal", () => {
		const e = estimate(A("JFK"), A("LHR"), "b789", "typical")!;
		const w = estimate(A("LHR"), A("JFK"), "b789", "typical")!;
		expect(e.windKt).toBeGreaterThan(0);
		expect(w.windKt).toBeLessThan(0);
		expect(w.blockMin - e.blockMin).toBeGreaterThan(30);
		const ec = estimate(A("JFK"), A("LHR"), "b789", "calm")!;
		const wc = estimate(A("LHR"), A("JFK"), "b789", "calm")!;
		expect(ec.windKt).toBe(0);
		expect(wc.windKt).toBe(0);
		// Only the destinations' arrival congestion differs (LHR holds longer than JFK).
		expect(Math.abs(ec.airMin - wc.airMin)).toBeLessThan(4);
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
