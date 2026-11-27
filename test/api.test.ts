import { describe, expect, it } from "vitest";
import { activeStatus, locationStatus } from "../src/api";
import { reduceFlights } from "../src/flights";
import type { LogRecord } from "../src/log";

const T = (iso: string) => Date.parse(iso);
const recs: LogRecord[] = [
	{ id: "a", t: "board", f: "a", at: "2026-11-01T10:00:00Z", from: "LHR", to: "CDG", km: 348, min: 30, seat: "1A" },
	{ id: "end:a", t: "land", f: "a", at: "2026-11-01T10:30:00Z" },
	{ id: "b", t: "board", f: "b", at: "2026-11-02T10:00:00Z", from: "CDG", to: "AMS", km: 398, min: 60, seat: "2B", tag: "Writing", task: "Placeholder task" },
];

describe("api snapshots", () => {
	it("reports the active flight with cities and live timing", () => {
		const s = activeStatus(reduceFlights(recs), T("2026-11-02T10:15:00Z"))!;
		expect(s.from).toMatchObject({ iata: "CDG", city: "Paris" });
		expect(s.to).toMatchObject({ iata: "AMS", city: "Amsterdam" });
		expect(s.remainingMs).toBe(45 * 60_000);
		expect(s.progress).toBeCloseTo(0.25);
		expect(s.dueAt).toBe(T("2026-11-02T11:00:00Z"));
		expect(s.paused).toBe(false);
		expect(s.tag).toBe("Writing");
	});
	it("is null on the ground and locates the traveller", () => {
		const flights = reduceFlights(recs.slice(0, 2));
		expect(activeStatus(flights, T("2026-11-02T00:00:00Z"))).toBeNull();
		expect(locationStatus(flights, "LHR")?.iata).toBe("CDG");
		expect(locationStatus([], "")).toBeNull();
	});
});
