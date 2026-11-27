/**
 * Flight-time estimates: gate-to-gate block time for a route, an aircraft, the
 * weather and the time of year. Pure — no Obsidian, no DOM.
 *
 * The model flies a flight plan the way a performance engineer would sketch it:
 *
 *  1. Taxi out, from a table of average taxi times at the busiest airports (large
 *     and medium airports otherwise), plus de-icing and low-visibility delays.
 *  2. Climb, integrated in 1,000 ft steps through the standard atmosphere (ISA):
 *     250 kt below 10,000 ft, the aircraft's climb CAS above, then its climb Mach
 *     once that is slower (the "crossover"). Rate of climb tapers with altitude.
 *  3. Cruise at the aircraft's cruise Mach (jets) or published cruise TAS
 *     (turboprops). On short routes the cruise level is the highest at which
 *     climb + descent still leave a short cruise.
 *  4. Descent on a 3° path: Mach, then descent CAS, then 250 kt below 10,000 ft.
 *  5. Approach (fixed), holding (weather), taxi in.
 *
 * Distance flown is the great circle plus a route-inefficiency share (airways,
 * departure and arrival procedures), which matters most on short hops.
 *
 * Winds aloft: a westerly jet whose strength depends on latitude, altitude and
 * season (strongest in winter, its core shifting toward the equator), with light
 * easterlies in the tropics. Its along-track component changes ground speed in
 * every step of the climb, cruise and descent.
 *
 * Aircraft numbers are typical published values (manufacturer specifications and
 * airport-planning documents), rounded. Certified flight-manual tables aren't
 * public. The free parameters (taxi, inefficiency, wind strength) are calibrated
 * against typical scheduled block times — see test/perf.test.ts for the benchmark.
 */

import { bearing, distanceKm, interpolate, type LatLon } from "./geo";

export const KM_PER_NM = 1.852;

// ── Standard atmosphere ───────────────────────────────────────────────────

const A0 = 661.4786; // speed of sound at sea level, kt
const TROPOPAUSE_FT = 36089;

function isaTemp(ft: number): number {
	return ft < TROPOPAUSE_FT ? 288.15 - 0.0019812 * ft : 216.65;
}
/** Pressure ratio p/p0. */
function isaDelta(ft: number): number {
	if (ft < TROPOPAUSE_FT) return Math.pow(isaTemp(ft) / 288.15, 5.25588);
	return 0.22336 * Math.exp(-(ft - TROPOPAUSE_FT) / 20806);
}
export function speedOfSound(ft: number): number {
	return 38.96785 * Math.sqrt(isaTemp(ft));
}
/** Calibrated airspeed → Mach at an altitude (compressible flow). */
export function casToMach(cas: number, ft: number): number {
	const qcP0 = Math.pow(1 + 0.2 * (cas / A0) ** 2, 3.5) - 1;
	return Math.sqrt(5 * (Math.pow(qcP0 / isaDelta(ft) + 1, 2 / 7) - 1));
}
export function casToTas(cas: number, ft: number): number {
	return casToMach(cas, ft) * speedOfSound(ft);
}

// ── Aircraft ──────────────────────────────────────────────────────────────

export type AircraftClass = "turboprop" | "regional" | "narrowbody" | "widebody";

export interface Aircraft {
	id: string;
	name: string;
	cls: AircraftClass;
	/** Cruise Mach (jets). Turboprops cruise at `cruiseKt` TAS instead. */
	cruiseMach?: number;
	/** Turboprop cruise true airspeed, knots. */
	cruiseKt?: number;
	/** Typical cruise altitude, feet. */
	cruiseFt: number;
	/** Climb speed schedule: CAS above 10,000 ft, then Mach (jets). */
	climbCas: number;
	climbMach?: number;
	/** Initial rate of climb, ft/min; tapers toward cruise altitude. */
	climbFpm: number;
	descentCas: number;
	descentMach?: number;
	/** Typical maximum range with passengers, km. */
	rangeKm: number;
}

export const AIRCRAFT: Aircraft[] = [
	{ id: "atr72", name: "ATR 72-600", cls: "turboprop", cruiseKt: 275, cruiseFt: 20000, climbCas: 170, climbFpm: 1400, descentCas: 230, rangeKm: 1500 },
	{ id: "q400", name: "De Havilland Dash 8-400", cls: "turboprop", cruiseKt: 345, cruiseFt: 25000, climbCas: 205, climbFpm: 2200, descentCas: 250, rangeKm: 2000 },
	{ id: "e175", name: "Embraer E175", cls: "regional", cruiseMach: 0.77, cruiseFt: 35000, climbCas: 290, climbMach: 0.72, climbFpm: 3000, descentCas: 290, descentMach: 0.76, rangeKm: 3700 },
	{ id: "a220", name: "Airbus A220-300", cls: "narrowbody", cruiseMach: 0.78, cruiseFt: 35000, climbCas: 290, climbMach: 0.76, climbFpm: 3000, descentCas: 290, descentMach: 0.78, rangeKm: 6300 },
	{ id: "a320n", name: "Airbus A320neo", cls: "narrowbody", cruiseMach: 0.78, cruiseFt: 37000, climbCas: 290, climbMach: 0.76, climbFpm: 2800, descentCas: 290, descentMach: 0.78, rangeKm: 6300 },
	{ id: "b38m", name: "Boeing 737 MAX 8", cls: "narrowbody", cruiseMach: 0.79, cruiseFt: 37000, climbCas: 290, climbMach: 0.76, climbFpm: 2800, descentCas: 290, descentMach: 0.78, rangeKm: 6500 },
	{ id: "a321n", name: "Airbus A321neo", cls: "narrowbody", cruiseMach: 0.78, cruiseFt: 35000, climbCas: 290, climbMach: 0.76, climbFpm: 2500, descentCas: 290, descentMach: 0.78, rangeKm: 7400 },
	{ id: "b789", name: "Boeing 787-9", cls: "widebody", cruiseMach: 0.85, cruiseFt: 39000, climbCas: 310, climbMach: 0.84, climbFpm: 2600, descentCas: 300, descentMach: 0.84, rangeKm: 14000 },
	{ id: "b77w", name: "Boeing 777-300ER", cls: "widebody", cruiseMach: 0.84, cruiseFt: 35000, climbCas: 310, climbMach: 0.84, climbFpm: 2400, descentCas: 300, descentMach: 0.84, rangeKm: 13600 },
	{ id: "a359", name: "Airbus A350-900", cls: "widebody", cruiseMach: 0.85, cruiseFt: 39000, climbCas: 300, climbMach: 0.84, climbFpm: 2600, descentCas: 300, descentMach: 0.84, rangeKm: 15000 },
	{ id: "a388", name: "Airbus A380-800", cls: "widebody", cruiseMach: 0.85, cruiseFt: 37000, climbCas: 300, climbMach: 0.84, climbFpm: 2200, descentCas: 300, descentMach: 0.84, rangeKm: 14800 },
	{ id: "a359u", name: "Airbus A350-900ULR", cls: "widebody", cruiseMach: 0.85, cruiseFt: 39000, climbCas: 300, climbMach: 0.84, climbFpm: 2300, descentCas: 300, descentMach: 0.84, rangeKm: 18000 },
];

export const AUTO = "auto";

export function findAircraft(id: string | undefined): Aircraft | undefined {
	return AIRCRAFT.find((a) => a.id === id);
}

/** What an airline would typically put on this route: turboprops on short
 * regional hops, jets between big airports, widebodies long-haul. */
export function autoAircraft(km: number, bothLarge = true): Aircraft {
	const pick = (id: string) => findAircraft(id)!;
	if (km < 250 && !bothLarge) return pick("q400");
	if (km < 450) return pick(bothLarge ? "a220" : "q400");
	if (km < 900 && !bothLarge) return pick("e175");
	if (km < 5000) return pick("b38m");
	if (km < 11000) return pick("b789");
	if (km < 14000) return pick("a359");
	return pick("a359u");
}

// ── Weather & winds ───────────────────────────────────────────────────────

export interface Weather {
	id: string;
	name: string;
	/** Multiplier on the seasonal jet stream (0 = calm air). */
	jet: number;
	/** Extra airborne holding before the approach, minutes. */
	holdMin: number;
	/** Extra taxi minutes (low-visibility procedures, snow). */
	taxiMin: number;
	/** De-icing at the gate, minutes. */
	deiceMin: number;
	/** Extra track distance flown around weather (0.08 = +8%). */
	reroute: number;
}

export const WEATHER: Weather[] = [
	{ id: "calm", name: "Calm, clear", jet: 0, holdMin: 0, taxiMin: 0, deiceMin: 0, reroute: 0 },
	{ id: "typical", name: "Typical winds", jet: 1, holdMin: 0, taxiMin: 0, deiceMin: 0, reroute: 0 },
	{ id: "jet", name: "Strong jet stream", jet: 1.8, holdMin: 0, taxiMin: 0, deiceMin: 0, reroute: 0 },
	{ id: "storms", name: "Thunderstorms", jet: 1, holdMin: 12, taxiMin: 4, deiceMin: 0, reroute: 0.08 },
	{ id: "fog", name: "Fog, low visibility", jet: 0.6, holdMin: 15, taxiMin: 6, deiceMin: 0, reroute: 0 },
	{ id: "snow", name: "Snow and icing", jet: 1, holdMin: 6, taxiMin: 8, deiceMin: 18, reroute: 0 },
];

export function findWeather(id: string | undefined): Weather {
	return WEATHER.find((w) => w.id === id) ?? WEATHER[1];
}

/** Calibrated mid-latitude jet core speed at its peak level, knots (annual mean). */
export const JET_KT = 65;
const JET_PEAK_FT = 34000;

/**
 * Westerly wind component (knots, + toward the east) at a latitude, altitude
 * and month (0 = January). The core sits near 40° in winter and 50° in summer
 * (mirrored in the southern hemisphere) and is ~35% stronger in winter.
 */
export function westerlyKt(lat: number, ft: number, month: number, scale = 1): number {
	if (!scale) return 0;
	const south = lat < 0;
	const a = Math.abs(lat);
	// Seasonal phase: 1 in local winter, -1 in local summer.
	const winter = Math.cos(((month - (south ? 6 : 0)) / 12) * 2 * Math.PI);
	const core = 45 - 5 * winter;
	const strength = 1 + 0.35 * winter;
	let band: number;
	if (a < 15) band = -0.15; // trade-wind easterlies
	else band = Math.exp(-(((a - core) / 17) ** 2)) * 1.15 - 0.15 * Math.max(0, (25 - a) / 10);
	const alt = ft <= JET_PEAK_FT ? ft / JET_PEAK_FT : Math.max(0.75, 1 - (ft - JET_PEAK_FT) / 20000);
	return JET_KT * scale * strength * band * alt;
}

// ── Airports: route overheads ─────────────────────────────────────────────

/** Average taxi-out / taxi-in minutes at the busiest airports (rounded from
 * published airport performance statistics). Others use size defaults. */
export const TAXI: Record<string, [number, number]> = {
	JFK: [24, 10], EWR: [22, 10], LGA: [22, 9], ORD: [18, 10], ATL: [18, 10], LAX: [16, 9], SFO: [18, 7],
	SEA: [15, 7], DFW: [16, 9], DEN: [15, 8], BOS: [17, 8], PHX: [13, 6], MIA: [17, 9], IAH: [15, 8],
	CLT: [18, 8], MSP: [15, 7], DTW: [15, 8], PHL: [20, 8], IAD: [15, 8], DCA: [16, 7], LAS: [14, 7],
	MCO: [14, 7], YYZ: [17, 8], YVR: [13, 6], MEX: [17, 8], GRU: [15, 8], LHR: [17, 8], LGW: [15, 7],
	CDG: [18, 9], FRA: [15, 8], AMS: [15, 8], MAD: [13, 7], BCN: [12, 6], FCO: [14, 7], MUC: [13, 6],
	IST: [18, 9], DXB: [18, 10], DOH: [15, 8], SIN: [11, 6], HKG: [13, 7], NRT: [15, 8], HND: [16, 8],
	ICN: [16, 8], PEK: [22, 10], PVG: [20, 10], CAN: [18, 9], DEL: [18, 9], BOM: [17, 9], SYD: [15, 7],
	MEL: [12, 6], JNB: [13, 7],
};

export interface Airfield extends LatLon {
	iata?: string;
	large?: boolean;
}

/** Average airborne arrival delay (holding, extended vectors), minutes, at
 * congested hubs — rounded from published airport performance statistics. */
export const ARRIVAL_DELAY: Record<string, number> = {
	LHR: 8, LGW: 4, JFK: 5, LGA: 5, EWR: 5, BOS: 3, SFO: 3, ORD: 3, ATL: 3, DFW: 2, DEN: 2, LAX: 3, SEA: 2,
	PHL: 3, IAD: 2, DCA: 3, MIA: 2, YYZ: 2, CDG: 3, FRA: 3, AMS: 3, MUC: 2, FCO: 2, MAD: 2, IST: 4, DXB: 3,
	HKG: 3, NRT: 2, HND: 3, ICN: 2, PEK: 4, PVG: 4, SYD: 3, MEL: 2, SIN: 2, DEL: 4, BOM: 5, GRU: 3, MEX: 4,
};

/** Terminal-area routing (departure + arrival procedures and vectors) added at
 * each end, nm: longest at the big hubs. */
function terminalNm(a: Airfield): number {
	if (a.iata && TAXI[a.iata]) return 18;
	return a.large ? 10 : 5;
}

function taxi(a: Airfield): [number, number] {
	if (a.iata && TAXI[a.iata]) return TAXI[a.iata];
	return a.large ? [12, 6] : [8, 4];
}

/** Airways, departure and arrival procedures: a share of the route plus a
 * fixed terminal-area extension (nm). Calibrated. */
const ROUTE_EXTRA = 0.035;
const HUB_PAIR_MIN = 2;
const HEADWIND_AVOID = 0.7;
const TAKEOFF_MIN = 1.5;
const APPROACH_MIN = 5;

// ── The estimate ──────────────────────────────────────────────────────────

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

export interface EstimateOptions {
	/** 0 = January. Defaults to the current month. */
	month?: number;
	/** Internal: scale winds / delays for the low–high range. */
	windScale?: number;
	delayMin?: number;
}

interface Profile {
	min: number;
	nm: number;
}

/** Along-track wind sampler over the route at a fraction of the way. */
type WindAt = (frac: number, ft: number) => number;

function climbProfile(ac: Aircraft, toFt: number, wind: WindAt, startFrac: number, routeNm: number): Profile {
	let min = 0;
	let nm = 0;
	const step = 1000;
	for (let h = 0; h < toFt; h += step) {
		const hm = Math.min(toFt, h + step);
		const mid = (h + hm) / 2;
		const roc = ac.climbFpm * Math.max(0.25, 1 - (0.78 * mid) / ac.cruiseFt);
		const dt = (hm - h) / roc;
		const tas = climbTas(ac, mid);
		const gs = Math.max(tas * 0.5, tas + wind(startFrac + nm / routeNm, mid));
		min += dt;
		nm += (gs * dt) / 60;
	}
	return { min, nm };
}

function climbTas(ac: Aircraft, ft: number): number {
	const cas = ft < 10000 ? Math.min(250, ac.climbCas) : ac.climbCas;
	const tas = casToTas(cas, ft);
	if (ac.climbMach) return Math.min(tas, ac.climbMach * speedOfSound(ft));
	return tas;
}

function descentTas(ac: Aircraft, ft: number): number {
	const cas = ft < 10000 ? Math.min(250, ac.descentCas) : ac.descentCas;
	const tas = casToTas(cas, ft);
	if (ac.descentMach) return Math.min(tas, ac.descentMach * speedOfSound(ft));
	return tas;
}

/** 3° descent: ~318 ft per nm along the ground. */
function descentProfile(ac: Aircraft, fromFt: number, wind: WindAt, endFrac: number, routeNm: number): Profile {
	let min = 0;
	let nm = 0;
	const step = 1000;
	for (let h = fromFt; h > 0; h -= step) {
		const lo = Math.max(0, h - step);
		const mid = (h + lo) / 2;
		const dNm = (h - lo) / 318;
		const tas = descentTas(ac, mid);
		const gs = Math.max(tas * 0.5, tas + wind(endFrac - nm / routeNm, mid));
		nm += dNm;
		min += (dNm / gs) * 60;
	}
	return { min, nm };
}

function cruiseTas(ac: Aircraft, ft: number): number {
	if (ac.cruiseMach) return Math.min(ac.cruiseMach * speedOfSound(ft), casToTas(ac.climbCas + 20, ft) * 1.02);
	// Turboprops: published TAS at cruise level; lower down, the same power gives less.
	return ac.cruiseKt! * (0.8 + 0.2 * Math.min(1, ft / ac.cruiseFt));
}

/**
 * Estimate a flight. Returns null when the route is beyond the aircraft's range.
 * `aircraftId` may be "auto" (or unknown) to pick a typical type for the route.
 */
export function estimate(from: Airfield, to: Airfield, aircraftId: string, weatherId: string, opts: EstimateOptions = {}): Estimate | null {
	const km = distanceKm(from, to);
	if (!Number.isFinite(km) || km <= 0) return null;
	const ac = findAircraft(aircraftId) ?? autoAircraft(km, !!(from.large && to.large));
	if (km > ac.rangeKm) return null;
	const wx = findWeather(weatherId);
	const month = opts.month ?? new Date().getMonth();
	const windScale = (opts.windScale ?? 1) * wx.jet;

	const gcNm = km / KM_PER_NM;
	const nm = gcNm * (1 + ROUTE_EXTRA + wx.reroute) + terminalNm(from) + terminalNm(to);

	// Track direction and latitude at a fraction of the way, sampled once.
	const samples = 8;
	const pts = Array.from({ length: samples + 1 }, (_, i) => {
		const t = i / samples;
		const p = interpolate(from, to, t);
		const q = interpolate(from, to, Math.min(1, t + 0.01));
		const r = interpolate(from, to, Math.max(0, t - 0.01));
		const trk = (bearing(t < 1 ? p : r, t < 1 ? q : p) * Math.PI) / 180;
		return { lat: p.lat, sin: Math.sin(trk) };
	});
	const wind: WindAt = (frac, ft) => {
		const i = Math.max(0, Math.min(samples, Math.round(frac * samples)));
		const w = westerlyKt(pts[i].lat, ft, month, windScale) * pts[i].sin;
		// Wind-optimal routing: flights into the jet pick tracks around its core,
		// so they meet only part of the headwind; tailwinds are ridden in full.
		return w < 0 ? w * HEADWIND_AVOID : w;
	};

	// Highest cruise level (1,000 ft steps) that leaves at least a short cruise:
	// binary search, since climb + descent distance grows with altitude.
	const fits = (ft: number) => {
		const c = climbProfile(ac, ft, wind, 0, nm);
		const d = descentProfile(ac, ft, wind, 1, nm);
		return { c, d, ok: c.nm + d.nm <= nm * 0.9 };
	};
	// Short routes are also flown lower in practice (ATC and airline planning):
	// roughly FL150 at 100 nm, FL300 at 300 nm.
	const capFt = Math.min(ac.cruiseFt, Math.max(8000, Math.floor((8000 + 75 * gcNm) / 1000) * 1000));
	let best = fits(capFt);
	let cruiseFt = capFt;
	if (!best.ok) {
		let lo = 4, hi = Math.round(capFt / 1000) - 1; // thousands of feet
		let found = fits(lo * 1000);
		let foundFt = lo * 1000;
		while (lo <= hi) {
			const mid = Math.floor((lo + hi) / 2);
			const f = fits(mid * 1000);
			if (f.ok) {
				found = f;
				foundFt = mid * 1000;
				lo = mid + 1;
			} else hi = mid - 1;
		}
		best = found;
		cruiseFt = foundFt;
	}
	let climb = best.c;
	let desc = best.d;
	if (climb.nm + desc.nm > nm) {
		// Very short hop: shrink both proportionally to fit the route.
		const k = nm / (climb.nm + desc.nm);
		climb = { min: climb.min * k, nm: climb.nm * k };
		desc = { min: desc.min * k, nm: desc.nm * k };
	}

	const cruiseNm = Math.max(0, nm - climb.nm - desc.nm);
	const tas = cruiseTas(ac, cruiseFt);
	let cruiseMin = 0;
	let windSum = 0;
	const segs = 6;
	for (let i = 0; i < segs; i++) {
		const frac = (climb.nm + (cruiseNm * (i + 0.5)) / segs) / nm;
		const w = wind(frac, cruiseFt);
		windSum += w;
		cruiseMin += (cruiseNm / segs / Math.max(tas * 0.5, tas + w)) * 60;
	}
	const windKt = windSum / segs;
	const groundKt = cruiseMin > 0 ? (cruiseNm / cruiseMin) * 60 : tas + windKt;

	const [tOut] = taxi(from);
	const [, tIn] = taxi(to);
	const taxiOut = tOut + wx.taxiMin + wx.deiceMin + (opts.delayMin ?? 0) * 0.5;
	const taxiIn = tIn + Math.round(wx.taxiMin / 2);
	// Hub-to-hub flights carry extra congestion time (sequencing, flow control)
	// that airlines build into their schedules.
	const hubPair = !!(from.iata && to.iata && TAXI[from.iata] && TAXI[to.iata]);
	const hold = wx.holdMin + (to.iata ? ARRIVAL_DELAY[to.iata] ?? 0 : 0) + (hubPair ? HUB_PAIR_MIN : 0) + (opts.delayMin ?? 0) * 0.5;

	// Plan distances are shares of the great-circle route, so the plane on the
	// map moves along it in step with the phases.
	const share = km / (climb.nm + cruiseNm + desc.nm);
	const plan: PlanStep[] = [
		["taxi", taxiOut, 0],
		["takeoff", TAKEOFF_MIN, 0],
		["climb", climb.min, climb.nm * share],
		["cruise", cruiseMin, cruiseNm * share],
		["descent", desc.min, desc.nm * share],
	];
	if (hold > 0) plan.push(["holding", hold, 0]);
	plan.push(["approach", APPROACH_MIN, 0], ["taxi-in", taxiIn, 0]);

	const blockMin = plan.reduce((s, p) => s + p[1], 0);
	const airMin = blockMin - taxiOut - taxiIn;

	return { aircraft: ac, weather: wx, km, blockMin, airMin, cruiseFt, windKt, groundKt, plan: roundPlan(plan) };
}

/** Minutes to 0.1 (at least 1 for any non-empty phase), km to 0.1. */
function roundPlan(plan: PlanStep[]): PlanStep[] {
	return plan.map(([p, m, k]) => [p, m > 0 ? Math.max(1, Math.round(m * 10) / 10) : 0, Math.round(k * 10) / 10] as PlanStep);
}

/**
 * Likely range for a route: half-strength vs. 1.6× winds (the day-to-day spread
 * of the jet), and a few minutes less or more ATC and taxi delay.
 */
export function estimateRange(from: Airfield, to: Airfield, aircraftId: string, weatherId: string, month?: number): [number, number] | null {
	const mid = estimate(from, to, aircraftId, weatherId, { month });
	if (!mid) return null;
	const lo = estimate(from, to, mid.aircraft.id, weatherId, { month, windScale: 0.5, delayMin: -4 });
	const hi = estimate(from, to, mid.aircraft.id, weatherId, { month, windScale: 1.6, delayMin: 10 });
	const vals = [lo?.blockMin ?? mid.blockMin, hi?.blockMin ?? mid.blockMin, mid.blockMin];
	return [Math.min(...vals), Math.max(...vals)];
}

export function planMinutes(plan: PlanStep[]): number {
	return plan.reduce((s, p) => s + p[1], 0);
}

/** Flight level label, e.g. 37000 → "FL370", 11000 → "11,000 ft". */
export function altitudeLabel(ft: number): string {
	if (ft >= 18000) return `FL${Math.round(ft / 1000) * 10}`;
	return `${(Math.round(ft / 500) * 500).toLocaleString()} ft`;
}
