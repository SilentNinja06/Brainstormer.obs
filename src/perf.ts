/**
 * Flight-time estimates: block time (gate to gate) for a route, an aircraft and
 * a weather picture. Pure — no Obsidian, no DOM.
 *
 * The model flies the route phase by phase, the way a flight plan does:
 *
 *   taxi out (+ de-icing) → take-off → climb → cruise → descent → (holding)
 *   → approach and landing → taxi in
 *
 *  - Cruise altitude is the aircraft's typical cruise level, lowered on short
 *    routes so climb + descent fit in ~85% of the distance (a 70 nm hop tops out
 *    around 11,000 ft, as it does in practice).
 *  - True airspeed at a lower level is reduced in proportion to altitude.
 *  - Winds aloft are a westerly jet whose strength depends on latitude (strong at
 *    30–60°, light trade-wind easterlies in the tropics) and altitude. The along-
 *    track component is applied to cruise: eastbound gains, westbound loses.
 *  - Weather adds holding, de-icing, slower taxi and storm re-routing.
 *
 * Performance figures are typical published values (manufacturer specifications
 * and airport-planning documents): cruise Mach/TAS, typical cruise level, average
 * climb and descent rates, and range. They are rounded planning numbers, not
 * certified flight-manual data, which isn't public.
 */

import { bearing, distanceKm, interpolate, type LatLon } from "./geo";

export const KM_PER_NM = 1.852;

export type AircraftClass = "turboprop" | "regional" | "narrowbody" | "widebody";

export interface Aircraft {
	id: string;
	name: string;
	cls: AircraftClass;
	/** Typical cruise true airspeed, knots. */
	cruiseKt: number;
	/** Typical cruise altitude, feet. */
	cruiseFt: number;
	/** Average climb rate to cruise, ft/min. */
	climbFpm: number;
	/** Average true airspeed in the climb, knots. */
	climbKt: number;
	descentFpm: number;
	descentKt: number;
	/** Typical maximum range with passengers, km. */
	rangeKm: number;
}

export const AIRCRAFT: Aircraft[] = [
	{ id: "atr72", name: "ATR 72-600", cls: "turboprop", cruiseKt: 275, cruiseFt: 20000, climbFpm: 1300, climbKt: 180, descentFpm: 1300, descentKt: 220, rangeKm: 1500 },
	{ id: "q400", name: "De Havilland Dash 8-400", cls: "turboprop", cruiseKt: 345, cruiseFt: 25000, climbFpm: 1800, climbKt: 230, descentFpm: 1500, descentKt: 260, rangeKm: 2000 },
	{ id: "e175", name: "Embraer E175", cls: "regional", cruiseKt: 430, cruiseFt: 35000, climbFpm: 2000, climbKt: 300, descentFpm: 2000, descentKt: 310, rangeKm: 3700 },
	{ id: "a220", name: "Airbus A220-300", cls: "narrowbody", cruiseKt: 447, cruiseFt: 35000, climbFpm: 2100, climbKt: 320, descentFpm: 2100, descentKt: 320, rangeKm: 6300 },
	{ id: "a320n", name: "Airbus A320neo", cls: "narrowbody", cruiseKt: 450, cruiseFt: 37000, climbFpm: 2000, climbKt: 330, descentFpm: 2200, descentKt: 330, rangeKm: 6300 },
	{ id: "b38m", name: "Boeing 737 MAX 8", cls: "narrowbody", cruiseKt: 453, cruiseFt: 37000, climbFpm: 2000, climbKt: 330, descentFpm: 2200, descentKt: 330, rangeKm: 6500 },
	{ id: "a321n", name: "Airbus A321neo", cls: "narrowbody", cruiseKt: 450, cruiseFt: 35000, climbFpm: 1900, climbKt: 330, descentFpm: 2200, descentKt: 330, rangeKm: 7400 },
	{ id: "b789", name: "Boeing 787-9", cls: "widebody", cruiseKt: 488, cruiseFt: 39000, climbFpm: 1800, climbKt: 350, descentFpm: 2200, descentKt: 340, rangeKm: 14000 },
	{ id: "b77w", name: "Boeing 777-300ER", cls: "widebody", cruiseKt: 482, cruiseFt: 35000, climbFpm: 1700, climbKt: 345, descentFpm: 2200, descentKt: 340, rangeKm: 13600 },
	{ id: "a359", name: "Airbus A350-900", cls: "widebody", cruiseKt: 488, cruiseFt: 39000, climbFpm: 1800, climbKt: 350, descentFpm: 2200, descentKt: 340, rangeKm: 15000 },
	{ id: "a388", name: "Airbus A380-800", cls: "widebody", cruiseKt: 488, cruiseFt: 37000, climbFpm: 1500, climbKt: 340, descentFpm: 2000, descentKt: 340, rangeKm: 14800 },
	{ id: "a359u", name: "Airbus A350-900ULR", cls: "widebody", cruiseKt: 488, cruiseFt: 39000, climbFpm: 1600, climbKt: 350, descentFpm: 2200, descentKt: 340, rangeKm: 18000 },
];

export const AUTO = "auto";

export interface Weather {
	id: string;
	name: string;
	/** Peak westerly jet at cruise in the mid-latitudes, knots. */
	jetKt: number;
	/** Extra minutes of airborne holding before the approach. */
	holdMin: number;
	/** Extra taxi minutes (low-visibility procedures, snow). */
	taxiMin: number;
	/** De-icing at the gate, minutes. */
	deiceMin: number;
	/** Extra track distance flown around weather (0.08 = +8%). */
	reroute: number;
}

export const WEATHER: Weather[] = [
	{ id: "calm", name: "Calm, clear", jetKt: 0, holdMin: 0, taxiMin: 0, deiceMin: 0, reroute: 0 },
	{ id: "typical", name: "Typical winds", jetKt: 70, holdMin: 0, taxiMin: 0, deiceMin: 0, reroute: 0 },
	{ id: "jet", name: "Strong jet stream", jetKt: 150, holdMin: 0, taxiMin: 0, deiceMin: 0, reroute: 0 },
	{ id: "storms", name: "Thunderstorms", jetKt: 70, holdMin: 12, taxiMin: 4, deiceMin: 0, reroute: 0.08 },
	{ id: "fog", name: "Fog, low visibility", jetKt: 40, holdMin: 15, taxiMin: 6, deiceMin: 0, reroute: 0 },
	{ id: "snow", name: "Snow and icing", jetKt: 70, holdMin: 6, taxiMin: 8, deiceMin: 18, reroute: 0 },
];

export function findAircraft(id: string | undefined): Aircraft | undefined {
	return AIRCRAFT.find((a) => a.id === id);
}

export function findWeather(id: string | undefined): Weather {
	return WEATHER.find((w) => w.id === id) ?? WEATHER[1];
}

/** What an airline would typically put on this route. */
export function autoAircraft(km: number): Aircraft {
	const pick = (id: string) => findAircraft(id)!;
	if (km < 500) return pick("q400");
	if (km < 1400) return pick("e175");
	if (km < 5000) return pick("b38m");
	if (km < 11000) return pick("b789");
	if (km < 14000) return pick("a359");
	return pick("a359u");
}

export type PlanPhase = "taxi" | "takeoff" | "climb" | "cruise" | "descent" | "holding" | "approach" | "taxi-in";

/** One leg of the flight: phase, minutes, and km of the route covered. */
export type PlanStep = [PlanPhase, number, number];

export interface Estimate {
	aircraft: Aircraft;
	weather: Weather;
	/** Great-circle distance, km. */
	km: number;
	/** Gate-to-gate minutes. */
	blockMin: number;
	airMin: number;
	cruiseFt: number;
	/** Along-track wind in cruise, knots (+ tailwind, − headwind). */
	windKt: number;
	groundKt: number;
	plan: PlanStep[];
}

const TAKEOFF_MIN = 2;
const APPROACH_MIN = 6;

/** Westerly wind strength by latitude, as a share of the mid-latitude jet.
 * Negative in the tropics (trade-wind easterlies). */
export function jetShare(lat: number): number {
	const a = Math.abs(lat);
	if (a < 15) return -0.15;
	if (a < 30) return -0.15 + ((a - 15) / 15) * 1.15;
	if (a <= 60) return 1;
	return Math.max(0.4, 1 - (a - 60) / 50);
}

/** Along-track wind for a leg, averaged over three points of the route. */
export function trackWindKt(from: LatLon, to: LatLon, jetKt: number, altShare: number): number {
	if (!jetKt) return 0;
	let sum = 0;
	for (const t of [0.25, 0.5, 0.75]) {
		const p = interpolate(from, to, t);
		const q = interpolate(from, to, Math.min(1, t + 0.01));
		const trk = (bearing(p, q) * Math.PI) / 180;
		// A westerly blows toward the east: its component along the track is sin(track).
		sum += jetKt * jetShare(p.lat) * altShare * Math.sin(trk);
	}
	return sum / 3;
}

export interface Airfield extends LatLon {
	large?: boolean;
}

/**
 * Estimate a flight. Returns null when the route is beyond the aircraft's range.
 * `aircraftId` may be "auto" (or unknown) to pick a typical type for the distance.
 */
export function estimate(from: Airfield, to: Airfield, aircraftId: string, weatherId: string): Estimate | null {
	const km = distanceKm(from, to);
	const ac = findAircraft(aircraftId) ?? autoAircraft(km);
	if (km > ac.rangeKm) return null;
	const wx = findWeather(weatherId);

	const nm = (km * (1 + wx.reroute)) / KM_PER_NM;
	// nm covered per foot of climb / descent
	const climbNmPerFt = ac.climbKt / 60 / ac.climbFpm;
	const descNmPerFt = ac.descentKt / 60 / ac.descentFpm;
	const cruiseFt = Math.max(4000, Math.min(ac.cruiseFt, (0.85 * nm) / (climbNmPerFt + descNmPerFt)));
	const altShare = cruiseFt / ac.cruiseFt;

	const climbMin = cruiseFt / ac.climbFpm;
	const descMin = cruiseFt / ac.descentFpm;
	const climbNm = cruiseFt * climbNmPerFt;
	const descNm = cruiseFt * descNmPerFt;
	const cruiseNm = Math.max(0, nm - climbNm - descNm);
	const tas = ac.cruiseKt * (0.72 + 0.28 * altShare);
	const windKt = trackWindKt(from, to, wx.jetKt, altShare);
	const groundKt = Math.max(tas * 0.5, tas + windKt);
	const cruiseMin = (cruiseNm / groundKt) * 60;

	const busy = (a: Airfield) => (a.large ? 1 : 0);
	const taxiOut = 7 + 6 * busy(from) + wx.taxiMin + wx.deiceMin;
	const taxiIn = 4 + 4 * busy(to) + Math.round(wx.taxiMin / 2);

	// Distances are shares of the great-circle route, so the plane on the map
	// moves along it in step with the phases.
	const routeShare = km / nm;
	const plan: PlanStep[] = [
		["taxi", taxiOut, 0],
		["takeoff", TAKEOFF_MIN, 0],
		["climb", climbMin, climbNm * KM_PER_NM * routeShare],
		["cruise", cruiseMin, cruiseNm * KM_PER_NM * routeShare],
		["descent", descMin, descNm * KM_PER_NM * routeShare],
	];
	if (wx.holdMin) plan.push(["holding", wx.holdMin, 0]);
	plan.push(["approach", APPROACH_MIN, 0], ["taxi-in", taxiIn, 0]);

	// Short hops: climb + descent can exceed 85% when the floor altitude wins;
	// rescale distances so they always sum to the route.
	const planKm = plan.reduce((s, p) => s + p[2], 0);
	if (planKm > 0) for (const p of plan) p[2] = (p[2] / planKm) * km;

	const blockMin = plan.reduce((s, p) => s + p[1], 0);
	const airMin = blockMin - taxiOut - taxiIn;
	return { aircraft: ac, weather: wx, km, blockMin, airMin, cruiseFt, windKt, groundKt, plan: roundPlan(plan) };
}

/** Whole minutes (at least 1 for any non-empty phase), km to 0.1. */
function roundPlan(plan: PlanStep[]): PlanStep[] {
	return plan.map(([p, m, k]) => [p, Math.max(m > 0 ? 1 : 0, Math.round(m)), Math.round(k * 10) / 10] as PlanStep);
}

export function planMinutes(plan: PlanStep[]): number {
	return plan.reduce((s, p) => s + p[1], 0);
}

/** Flight level label, e.g. 37000 → "FL370", 11000 → "11,000 ft". */
export function altitudeLabel(ft: number): string {
	if (ft >= 18000) return `FL${Math.round(ft / 1000) * 10}`;
	return `${(Math.round(ft / 500) * 500).toLocaleString()} ft`;
}
