import { findAirport } from "./airports";

export function clock(ms: number): string {
	const total = Math.max(0, Math.ceil(ms / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	const mm = String(m).padStart(2, "0");
	const ss = String(s).padStart(2, "0");
	return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function hm(min: number): string {
	const m = Math.round(min);
	if (m < 60) return `${m}m`;
	const h = Math.floor(m / 60);
	return m % 60 ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${h}h`;
}

export function km(n: number): string {
	return `${Math.round(n).toLocaleString()} km`;
}

export function timeOfDay(t: number): string {
	return new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function dateShort(t: number): string {
	return new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

export function cityOf(iata: string): string {
	return findAirport(iata)?.city ?? iata;
}

/** Stable small hash for decorative things (gate, barcode). */
export function hash(s: string): number {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
	return h >>> 0;
}

export function gateFor(id: string): string {
	const h = hash(id);
	return "ABCDEF"[h % 6] + String(1 + ((h >>> 3) % 40));
}

export function randomSeat(rand: () => number = Math.random): string {
	return String(1 + Math.floor(rand() * 38)) + "ABCDEF"[Math.floor(rand() * 6)];
}
