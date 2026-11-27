import { geoGraticule10, geoOrthographic, geoPath, type GeoPermissibleObjects } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import landTopo from "world-atlas/land-110m.json";
import { allAirports, type Airport } from "../airports";
import { centralAngle, interpolate, type LatLon } from "../geo";

const NS = "http://www.w3.org/2000/svg";
let land: GeoPermissibleObjects | null = null;

function landShape(): GeoPermissibleObjects {
	if (!land) {
		const topo = landTopo as unknown as Topology<{ land: GeometryCollection }>;
		land = feature(topo, topo.objects.land) as unknown as GeoPermissibleObjects;
	}
	return land;
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[K] {
	const node = document.createElementNS(NS, tag);
	for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
	parent?.appendChild(node);
	return node;
}

export interface GlobeOptions {
	from: Airport;
	to: Airport;
	/** 0..1 along the route. */
	t: number;
	size: number;
	/** Draw small dots for other large airports in view. */
	airports?: boolean;
	/** Static overview: frame the whole route instead of following the plane. */
	overview?: boolean;
}

const PLANE =
	"M0,-11 C1.2,-11 1.8,-9.5 1.8,-8 L1.8,-3 L10,2 L10,4 L1.8,1.5 L1.4,7 L4,9 L4,10.5 L0,9.5 L-4,10.5 L-4,9 L-1.4,7 L-1.8,1.5 L-10,4 L-10,2 L-1.8,-3 L-1.8,-8 C-1.8,-9.5 -1.2,-11 0,-11 Z";

/** Render an orthographic globe centred on the plane with the route drawn on it. */
export function renderGlobe(container: HTMLElement, o: GlobeOptions): SVGSVGElement {
	const { size } = o;
	const routeAngle = centralAngle(o.from, o.to);
	const plane = interpolate(o.from, o.to, o.t);
	const centre: LatLon = o.overview ? interpolate(o.from, o.to, 0.5) : plane;
	// Show roughly the whole route: half-width covers ~70% of it (more in overview).
	const view = Math.min(Math.PI / 2, Math.max(0.035, routeAngle * (o.overview ? 0.62 : 0.7)));
	const scale = (size * 0.46) / Math.sin(view);
	const proj = geoOrthographic()
		.translate([size / 2, size / 2])
		.scale(scale)
		.rotate([-centre.lon, -centre.lat])
		.precision(0.5);
	const path = geoPath(proj);

	const svg = el("svg", { viewBox: `0 0 ${size} ${size}`, class: "bs-globe", role: "img" });
	svg.setAttribute("aria-label", `Route from ${o.from.city} to ${o.to.city}`);

	el("path", { d: path({ type: "Sphere" }) ?? "", class: "bs-globe-sea" }, svg);
	el("path", { d: path(geoGraticule10()) ?? "", class: "bs-globe-grid" }, svg);
	el("path", { d: path(landShape()) ?? "", class: "bs-globe-land" }, svg);

	if (o.airports) {
		const g = el("g", { class: "bs-globe-airports" }, svg);
		let n = 0;
		for (const a of allAirports()) {
			if (!a.large || a === o.from || a === o.to) continue;
			if (centralAngle(centre, a) > view * 1.3) continue;
			const p = proj([a.lon, a.lat]);
			if (!p) continue;
			el("circle", { cx: p[0], cy: p[1], r: 1.6 }, g);
			if (++n > 80) break;
		}
	}

	const line = (a: LatLon, b: LatLon) => path({ type: "LineString", coordinates: [[a.lon, a.lat], [b.lon, b.lat]] }) ?? "";
	el("path", { d: line(o.from, o.to), class: "bs-globe-route" }, svg);
	if (o.t > 0) el("path", { d: line(o.from, plane), class: "bs-globe-flown" }, svg);

	for (const [a, cls] of [[o.from, "from"], [o.to, "to"]] as const) {
		const p = proj([a.lon, a.lat]);
		if (!p) continue;
		el("circle", { cx: p[0], cy: p[1], r: 4, class: `bs-globe-pin bs-globe-pin-${cls}` }, svg);
		const label = el("text", { x: p[0] + 7, y: p[1] - 7, class: "bs-globe-label" }, svg);
		label.textContent = a.iata;
	}

	const pp = proj([plane.lon, plane.lat]);
	if (pp) {
		const ahead = interpolate(o.from, o.to, Math.min(1, o.t + 0.01));
		const behind = interpolate(o.from, o.to, Math.max(0, o.t - 0.01));
		const a = proj([ahead.lon, ahead.lat]);
		const b = proj([behind.lon, behind.lat]);
		const angle = a && b ? (Math.atan2(a[0] - b[0], b[1] - a[1]) * 180) / Math.PI : 0;
		const g = el("g", { transform: `translate(${pp[0]},${pp[1]}) rotate(${angle}) scale(${size / 260})`, class: "bs-globe-plane" }, svg);
		el("path", { d: PLANE }, g);
	}

	container.empty();
	container.appendChild(svg);
	return svg;
}

export interface LocationGlobeOptions {
	here: Airport;
	size: number;
	/** Recent legs of the journey, oldest first, drawn as a trail ending here. */
	trail?: [Airport, Airport][];
}

/** The globe on the ground: centred on where you are, with the last legs of
 * your journey drawn as a trail. */
export function renderLocationGlobe(container: HTMLElement, o: LocationGlobeOptions): SVGSVGElement {
	const { size, here } = o;
	const trail = o.trail ?? [];
	let reach = 0.18; // ~1,150 km either side
	for (const [a, b] of trail) reach = Math.max(reach, centralAngle(here, a) * 1.15, centralAngle(here, b) * 1.15);
	const view = Math.min(Math.PI / 2, reach);
	const proj = geoOrthographic()
		.translate([size / 2, size / 2])
		.scale((size * 0.46) / Math.sin(view))
		.rotate([-here.lon, -here.lat])
		.precision(0.5);
	const path = geoPath(proj);

	const svg = el("svg", { viewBox: `0 0 ${size} ${size}`, class: "bs-globe", role: "img" });
	svg.setAttribute("aria-label", `You are in ${here.city}`);
	el("path", { d: path({ type: "Sphere" }) ?? "", class: "bs-globe-sea" }, svg);
	el("path", { d: path(geoGraticule10()) ?? "", class: "bs-globe-grid" }, svg);
	el("path", { d: path(landShape()) ?? "", class: "bs-globe-land" }, svg);

	const g = el("g", { class: "bs-globe-airports" }, svg);
	let n = 0;
	for (const a of allAirports()) {
		if (!a.large || a === here || centralAngle(here, a) > view * 1.3) continue;
		const p = proj([a.lon, a.lat]);
		if (!p) continue;
		el("circle", { cx: p[0], cy: p[1], r: 1.6 }, g);
		if (++n > 80) break;
	}

	const seen = new Set<string>();
	trail.forEach(([a, b], i) => {
		const d = path({ type: "LineString", coordinates: [[a.lon, a.lat], [b.lon, b.lat]] }) ?? "";
		const leg = el("path", { d, class: "bs-globe-flown bs-globe-trail" }, svg);
		leg.style.opacity = String(0.35 + (0.65 * (i + 1)) / trail.length);
		for (const x of [a, b]) {
			if (x === here || seen.has(x.iata)) continue;
			seen.add(x.iata);
			const p = proj([x.lon, x.lat]);
			if (p) el("circle", { cx: p[0], cy: p[1], r: 3, class: "bs-globe-pin" }, svg);
		}
	});

	const p = proj([here.lon, here.lat]);
	if (p) {
		el("circle", { cx: p[0], cy: p[1], r: 9, class: "bs-globe-here-ring" }, svg);
		el("circle", { cx: p[0], cy: p[1], r: 4.5, class: "bs-globe-pin bs-globe-pin-to" }, svg);
		const label = el("text", { x: p[0] + 10, y: p[1] - 9, class: "bs-globe-label" }, svg);
		label.textContent = here.iata;
	}

	container.empty();
	container.appendChild(svg);
	return svg;
}
