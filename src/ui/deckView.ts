import { ItemView, setIcon, WorkspaceLeaf } from "obsidian";
import type BrainstormerPlugin from "../main";
import { findAirport } from "../airports";
import { currentFlight, dueAt, isPaused, phase, progress, remainingMs, routeProgress, type Flight, type Phase } from "../flights";
import { altitudeLabel, findAircraft, findWeather } from "../perf";
import { clock, cityOf, hm, km, timeOfDay } from "../format";
import { WakeLock } from "../cabin";
import { renderGlobe } from "./globe";
import { renderPass } from "./modals";

export const DECK_VIEW = "brainstormer-deck";

export const PHASE_LABEL: Record<Phase, string> = {
	boarding: "Boarding",
	taxi: "Taxiing",
	takeoff: "Take-off",
	holding: "Holding",
	approach: "On approach",
	"taxi-in": "Taxiing to gate",
	climb: "Climbing",
	cruise: "Cruising",
	descent: "Descending",
	paused: "Holding pattern",
	landed: "Landed",
	diverted: "Diverted",
};

/** The in-flight screen: globe, countdown, and controls. */
export class DeckView extends ItemView {
	private flightId: string | null = null;
	private lastGlobe = 0;
	private globeEl: HTMLElement | null = null;
	private timeEl: HTMLElement | null = null;
	private subEl: HTMLElement | null = null;
	private phaseEl: HTMLElement | null = null;
	private barEl: HTMLElement | null = null;
	private distEl: HTMLElement | null = null;
	private etaEl: HTMLElement | null = null;
	private pauseBtn: HTMLButtonElement | null = null;
	private wake = new WakeLock();
	private unsub: (() => void) | null = null;

	constructor(leaf: WorkspaceLeaf, private plugin: BrainstormerPlugin) {
		super(leaf);
	}

	getViewType(): string {
		return DECK_VIEW;
	}
	getDisplayText(): string {
		return "Flight deck";
	}
	getIcon(): string {
		return "plane";
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("bs-deck");
		this.unsub = this.plugin.store.onChange(() => this.render());
		this.registerInterval(window.setInterval(() => this.tick(), 1000));
		this.registerDomEvent(document, "visibilitychange", () => {
			if (document.visibilityState === "visible") {
				this.lastGlobe = 0;
				this.render();
			}
		});
		this.render();
	}

	async onClose(): Promise<void> {
		this.unsub?.();
		this.wake.release();
	}

	private render(): void {
		const c = this.contentEl;
		const f = currentFlight(this.plugin.store.flights);
		c.empty();
		this.globeEl = this.timeEl = this.subEl = this.phaseEl = this.barEl = this.distEl = this.etaEl = this.pauseBtn = null;
		this.flightId = f?.id ?? null;
		this.lastGlobe = 0;
		this.renderStorageWarning(c);
		if (!f) {
			this.wake.release();
			this.renderIdle(c);
			return;
		}
		if (this.plugin.settings.keepAwake) void this.wake.acquire();
		this.renderFlight(c, f);
		this.tick();
	}

	private renderStorageWarning(c: HTMLElement): void {
		const st = this.plugin.store;
		if (st.status === "unreadable" || st.pendingCount > 0) {
			const w = c.createDiv({ cls: "bs-warn" });
			w.setText(
				st.status === "unreadable"
					? `Can't read the flight log (${st.path}). Nothing will be written to it until it reads cleanly. New flights are kept safely in a queue.`
					: `${st.pendingCount} flight update${st.pendingCount === 1 ? "" : "s"} waiting to be written to ${st.path}.`,
			);
		}
	}

	private renderIdle(c: HTMLElement): void {
		const idle = c.createDiv({ cls: "bs-idle" });
		const here = this.plugin.currentLocation();
		idle.createDiv({ cls: "bs-eyebrow", text: "Current location" });
		idle.createEl("h2", { text: here ? `${here.city} (${here.iata})` : "No home airport yet" });
		if (here) {
			const g = idle.createDiv({ cls: "bs-deck-globe" });
			const size = Math.max(200, Math.min(c.clientWidth || 320, 520));
			this.plugin.drawGlobe(g, size);
			const legs = this.plugin.journeyTrail().length;
			if (legs) idle.createDiv({ cls: "bs-muted", text: `Your last ${legs === 1 ? "leg" : `${legs} legs`} of the journey` });
		}
		const btn = idle.createEl("button", { cls: "mod-cta bs-board-btn", text: "Book a flight" });
		btn.onclick = () => this.plugin.openBook();
		const last = [...this.plugin.store.flights].reverse().find((f) => f.outcome !== "active");
		if (last) {
			idle.createDiv({ cls: "bs-eyebrow bs-gap", text: "Last flight" });
			renderPass(idle, last, { status: last.outcome === "landed" ? "Landed" : "Diverted" });
		}
	}

	private renderFlight(c: HTMLElement, f: Flight): void {
		const head = c.createDiv({ cls: "bs-deck-head" });
		const route = head.createDiv({ cls: "bs-deck-route" });
		route.createSpan({ cls: "bs-code", text: f.from });
		route.createSpan({ cls: "bs-deck-dash" });
		route.createSpan({ cls: "bs-deck-plane", text: "✈" });
		route.createSpan({ cls: "bs-deck-dash" });
		route.createSpan({ cls: "bs-code", text: f.to });
		this.phaseEl = head.createDiv({ cls: "bs-phase" });
		head.createDiv({ cls: "bs-muted", text: `${cityOf(f.from)} → ${cityOf(f.to)}${f.tag ? ` · ${f.tag}` : ""}` });
		if (f.task) head.createDiv({ cls: "bs-deck-task", text: f.task });
		const ac = findAircraft(f.ac);
		if (ac) head.createDiv({ cls: "bs-muted bs-deck-ac", text: [ac.name, f.alt ? altitudeLabel(f.alt) : "", f.wx ? findWeather(f.wx).name : ""].filter(Boolean).join(" · ") });

		this.globeEl = c.createDiv({ cls: "bs-deck-globe" });

		const panel = c.createDiv({ cls: "bs-deck-panel" });
		const bar = panel.createDiv({ cls: "bs-progress" });
		this.barEl = bar.createDiv({ cls: "bs-progress-fill" });
		const nums = panel.createDiv({ cls: "bs-deck-nums" });
		const left = nums.createDiv();
		left.createDiv({ cls: "bs-eyebrow", text: "Time remaining" });
		this.timeEl = left.createDiv({ cls: "bs-deck-time" });
		this.subEl = left.createDiv({ cls: "bs-muted" });
		const right = nums.createDiv({ cls: "bs-right" });
		right.createDiv({ cls: "bs-eyebrow", text: "Distance remaining" });
		this.distEl = right.createDiv({ cls: "bs-deck-dist" });
		this.etaEl = right.createDiv({ cls: "bs-muted" });

		const ctrls = c.createDiv({ cls: "bs-deck-ctrls" });
		const mk = (icon: string, label: string, fn: () => void, cls = "") => {
			const b = ctrls.createEl("button", { cls: `bs-ctrl ${cls}`, attr: { "aria-label": label } });
			setIcon(b.createSpan(), icon);
			b.createSpan({ text: label });
			b.onclick = fn;
			return b;
		};
		this.pauseBtn = mk("pause", "Pause", () => void this.plugin.togglePause(f));
		mk("notebook-pen", "Note", () => this.plugin.openNote(f));
		mk("corner-down-left", "Divert", () => this.plugin.confirmDivert(f), "is-danger");
	}

	private tick(): void {
		const f = this.plugin.store.flights.find((x) => x.id === this.flightId);
		if (!f || !this.timeEl) return;
		if (f.outcome !== "active") {
			this.render();
			return;
		}
		const now = Date.now();
		const p = progress(f, now);
		const paused = isPaused(f);
		this.timeEl.setText(clock(remainingMs(f, now)));
		this.subEl?.setText(`of ${hm(f.min)}`);
		this.phaseEl?.setText(PHASE_LABEL[phase(f, now)]);
		this.phaseEl?.toggleClass("is-paused", paused);
		this.barEl?.style.setProperty("width", `${(p * 100).toFixed(2)}%`);
		const rp = routeProgress(f, now);
		this.distEl?.setText(km(f.km * (1 - rp)));
		const due = dueAt(f, now);
		this.etaEl?.setText(due ? `Arrives ${timeOfDay(due)}` : "Paused");
		if (this.pauseBtn) {
			const icon = this.pauseBtn.firstElementChild as HTMLElement;
			setIcon(icon, paused ? "play" : "pause");
			(this.pauseBtn.lastElementChild as HTMLElement).setText(paused ? "Resume" : "Pause");
			this.pauseBtn.setAttr("aria-label", paused ? "Resume" : "Pause");
		}
		// The globe is the heavy part: redraw every 5 s, or on resize.
		const g = this.globeEl;
		if (g && (now - this.lastGlobe > 5000 || g.dataset.w !== String(g.clientWidth))) {
			const from = findAirport(f.from);
			const to = findAirport(f.to);
			const size = Math.max(200, Math.min(g.clientWidth || 320, 520));
			if (from && to) {
				renderGlobe(g, { from, to, t: rp, size, airports: true });
				g.dataset.w = String(g.clientWidth);
			}
			this.lastGlobe = now;
		}
	}
}
