import { Platform } from "obsidian";

/** Run a named Shortcut (iOS, iPadOS, macOS). Returns false when unsupported. */
export function runShortcut(name: string, input?: string): boolean {
	if (!name || !(Platform.isIosApp || Platform.isMacOS)) return false;
	let url = `shortcuts://run-shortcut?name=${encodeURIComponent(name)}`;
	if (input !== undefined) url += `&input=text&text=${encodeURIComponent(input)}`;
	try {
		window.open(url);
		return true;
	} catch (e) {
		console.warn("Brainstormer: could not open Shortcuts", e);
		return false;
	}
}

/** A soft two-note cabin chime, synthesized — no audio asset to ship. */
export function chime(): void {
	try {
		const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!Ctx) return;
		const ctx = new Ctx();
		const note = (freq: number, start: number) => {
			const o = ctx.createOscillator();
			const g = ctx.createGain();
			o.type = "sine";
			o.frequency.value = freq;
			g.gain.setValueAtTime(0, ctx.currentTime + start);
			g.gain.linearRampToValueAtTime(0.25, ctx.currentTime + start + 0.02);
			g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + 1.4);
			o.connect(g).connect(ctx.destination);
			o.start(ctx.currentTime + start);
			o.stop(ctx.currentTime + start + 1.5);
		};
		note(659.25, 0);
		note(523.25, 0.45);
		window.setTimeout(() => void ctx.close().catch(() => undefined), 2500);
	} catch {
		/* audio is a nicety */
	}
}

interface WakeLockLike {
	release(): Promise<void>;
}

/** Keep the screen on while the flight deck is visible (where supported). */
export class WakeLock {
	private lock: WakeLockLike | null = null;
	async acquire(): Promise<void> {
		if (this.lock) return;
		try {
			const wl = (navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<WakeLockLike> } }).wakeLock;
			if (wl) this.lock = await wl.request("screen");
		} catch {
			this.lock = null;
		}
	}
	release(): void {
		void this.lock?.release().catch(() => undefined);
		this.lock = null;
	}
}
