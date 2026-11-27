/** Great-circle helpers. Pure — no Obsidian, no DOM. */

export interface LatLon {
	lat: number;
	lon: number;
}

export const EARTH_RADIUS_KM = 6371.0088;
/** Equatorial circumference, used for "times around the Earth". */
export const EARTH_CIRCUMFERENCE_KM = 40075;

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Central angle between two points, in radians. */
export function centralAngle(a: LatLon, b: LatLon): number {
	const dLat = rad(b.lat - a.lat);
	const dLon = rad(b.lon - a.lon);
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
	return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function distanceKm(a: LatLon, b: LatLon): number {
	return centralAngle(a, b) * EARTH_RADIUS_KM;
}

/** Point a fraction `t` (0..1) of the way along the great circle from a to b. */
export function interpolate(a: LatLon, b: LatLon, t: number): LatLon {
	const d = centralAngle(a, b);
	if (d < 1e-9) return { lat: a.lat, lon: a.lon };
	const A = Math.sin((1 - t) * d) / Math.sin(d);
	const B = Math.sin(t * d) / Math.sin(d);
	const [la1, lo1, la2, lo2] = [rad(a.lat), rad(a.lon), rad(b.lat), rad(b.lon)];
	const x = A * Math.cos(la1) * Math.cos(lo1) + B * Math.cos(la2) * Math.cos(lo2);
	const y = A * Math.cos(la1) * Math.sin(lo1) + B * Math.cos(la2) * Math.sin(lo2);
	const z = A * Math.sin(la1) + B * Math.sin(la2);
	return { lat: deg(Math.atan2(z, Math.sqrt(x * x + y * y))), lon: deg(Math.atan2(y, x)) };
}

/** Initial bearing from a to b, degrees clockwise from north (0..360). */
export function bearing(a: LatLon, b: LatLon): number {
	const [la1, la2, dLon] = [rad(a.lat), rad(b.lat), rad(b.lon - a.lon)];
	const y = Math.sin(dLon) * Math.cos(la2);
	const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
	return (deg(Math.atan2(y, x)) + 360) % 360;
}
