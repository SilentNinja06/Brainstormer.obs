import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseLog, type LogRecord } from "../src/log";
import { routeProgress, readPlan, currentFlight, dueAt, elapsedMs, isPaused, kmFlown, overdue, phase, reduceFlights, remainingMs } from "../src/flights";

const golden = readFileSync(new URL("./fixtures/flight-log.md", import.meta.url), "utf8");
const T = (iso: string) => Date.parse(iso);

describe("reduceFlights (golden file)", () => {
	const flights = reduceFlights(parseLog(golden).records);
	const now = T("2026-11-22T09:20:00.000Z");
	it("builds three flights and ignores the truncated one", () => {
		expect(flights.map((f) => f.id)).toEqual(["f_a", "f_b", "f_c", "f_e"]);
	});
	it("subtracts pauses: landed after 30 focused minutes", () => {
		const a = flights[0];
		expect(a.outcome).toBe("landed");
		expect(elapsedMs(a, now)).toBe(30 * 60_000);
		expect(a.notes.map((n) => n.text)).toEqual(["Draft done."]);
	});
	it("first ending wins when two devices end the same flight", () => {
		const b = flights[1];
		expect(b.outcome).toBe("diverted");
		expect(elapsedMs(b, now)).toBe(15 * 60_000);
		expect(kmFlown(b, now)).toBeCloseTo(398 / 4);
	});
	it("tracks the active flight on the wall clock", () => {
		const c = currentFlight(flights)!;
		expect(c.id).toBe("f_c");
		expect(remainingMs(c, now)).toBe(25 * 60_000);
		expect(phase(c, now)).toBe("cruise");
	});
});

describe("pause / due / overdue", () => {
	const board: LogRecord = { id: "f", t: "board", f: "f", at: "2026-01-01T00:00:00.000Z", from: "A", to: "B", km: 100, min: 10, seat: "1A" };
	const ev = (t: string, at: string, id = t + at): LogRecord => ({ id, t, f: "f", at });

	it("is paused until resumed and has no due time while paused", () => {
		const [f] = reduceFlights([board, ev("pause", "2026-01-01T00:02:00.000Z")]);
		const now = T("2026-01-01T00:30:00.000Z");
		expect(isPaused(f)).toBe(true);
		expect(dueAt(f, now)).toBeNull();
		expect(elapsedMs(f, now)).toBe(2 * 60_000);
	});
	it("pushes the due time out by the paused span", () => {
		const [f] = reduceFlights([board, ev("pause", "2026-01-01T00:02:00.000Z"), ev("resume", "2026-01-01T00:07:00.000Z")]);
		expect(dueAt(f, T("2026-01-01T00:08:00.000Z"))).toBe(T("2026-01-01T00:15:00.000Z"));
	});
	it("reports overdue flights with their exact landing time (app was asleep)", () => {
		const flights = reduceFlights([board]);
		const o = overdue(flights, T("2026-01-01T03:00:00.000Z"));
		expect(o).toHaveLength(1);
		expect(o[0].at).toBe(T("2026-01-01T00:10:00.000Z"));
	});
	it("orders events by time, not by line order", () => {
		const [f] = reduceFlights([board, ev("resume", "2026-01-01T00:07:00.000Z"), ev("pause", "2026-01-01T00:02:00.000Z")]);
		expect(isPaused(f)).toBe(false);
		expect(elapsedMs(f, T("2026-01-01T00:08:00.000Z"))).toBe(3 * 60_000);
	});
	it("hides a voided flight without needing to remove its lines", () => {
		expect(reduceFlights([board, ev("void", "2026-01-01T01:00:00.000Z", "void:f")])).toHaveLength(0);
	});
	it("ignores events after the flight ended", () => {
		const [f] = reduceFlights([board, ev("land", "2026-01-01T00:10:00.000Z", "end:f"), ev("pause", "2026-01-01T00:11:00.000Z")]);
		expect(f.outcome).toBe("landed");
		expect(f.pauses).toHaveLength(0);
	});
});

describe("flight plan (0.3.0 records)", () => {
	const flights = reduceFlights(parseLog(golden).records);
	const e = flights.find((f) => f.id === "f_e")!;
	const at = (min: number) => T("2026-11-24T09:00:00.000Z") + min * 60_000;
	it("reads the plan and scales it to the flight's minutes and km", () => {
		expect(e.ac).toBe("q400");
		expect(e.plan!.reduce((s, p) => s + p[1], 0)).toBeCloseTo(47);
		expect(e.plan!.reduce((s, p) => s + p[2], 0)).toBeCloseTo(151);
	});
	it("walks the phases on the clock", () => {
		const live = { ...e, outcome: "active" as const, endedAt: undefined };
		expect(phase(live, at(5))).toBe("taxi");
		expect(phase(live, at(14))).toBe("takeoff");
		expect(phase(live, at(20))).toBe("climb");
		expect(phase(live, at(30))).toBe("descent");
		expect(phase(live, at(36))).toBe("approach");
		expect(phase(live, at(44))).toBe("taxi-in");
	});
	it("keeps the plane at the gate while taxiing and moves it along the route in the air", () => {
		const live = { ...e, outcome: "active" as const, endedAt: undefined };
		expect(routeProgress(live, at(10))).toBe(0);
		expect(routeProgress(live, at(23))).toBeGreaterThan(0.3);
		expect(routeProgress(live, at(34))).toBeCloseTo(1);
	});
	it("ignores a malformed plan instead of failing", () => {
		expect(readPlan([["warp", 1, 1]], 30, 100)).toBeUndefined();
		expect(readPlan("nope", 30, 100)).toBeUndefined();
		expect(readPlan([["taxi", 0, 0]], 30, 100)).toBeUndefined();
	});
});
