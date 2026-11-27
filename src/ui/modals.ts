import { App, Modal } from "obsidian";
import type BrainstormerPlugin from "../main";
import { findAirport } from "../airports";
import type { Flight } from "../flights";
import { elapsedMs, kmFlown } from "../flights";
import { altitudeLabel, findAircraft, findWeather } from "../perf";
import { cityOf, dateShort, gateFor, hash, hm, km, timeOfDay } from "../format";
import { tierFor, totals } from "../stats";
import { renderGlobe } from "./globe";

/** Decorative boarding pass. Also used to view past flights. */
export function renderPass(parent: HTMLElement, f: Flight, opts: { status?: string } = {}): HTMLElement {
	const pass = parent.createDiv({ cls: "bs-pass" });
	const top = pass.createDiv({ cls: "bs-pass-top" });
	top.createSpan({ cls: "bs-eyebrow", text: dateShort(f.boardedAt) });
	if (opts.status) top.createSpan({ cls: `bs-pass-status bs-pass-status-${opts.status.toLowerCase()}`, text: opts.status });

	const route = pass.createDiv({ cls: "bs-pass-route" });
	const end = (code: string, align: string) => {
		const d = route.createDiv({ cls: `bs-pass-end ${align}` });
		d.createDiv({ cls: "bs-pass-code", text: code });
		d.createDiv({ cls: "bs-muted", text: cityOf(code) });
	};
	end(f.from, "is-left");
	const mid = route.createDiv({ cls: "bs-pass-mid" });
	mid.createDiv({ cls: "bs-pass-plane", text: "✈" });
	mid.createDiv({ cls: "bs-muted", text: hm(f.min) });
	end(f.to, "is-right");

	const grid = pass.createDiv({ cls: "bs-pass-grid" });
	const cell = (label: string, value: string) => {
		const c = grid.createDiv();
		c.createDiv({ cls: "bs-eyebrow", text: label });
		c.createDiv({ cls: "bs-pass-val", text: value });
	};
	cell("Boarding", timeOfDay(f.boardedAt));
	cell("Gate", gateFor(f.id));
	cell("Seat", f.seat || "—");
	cell("Distance", km(f.km));
	const ac = findAircraft(f.ac);
	if (ac) cell("Aircraft", ac.name.replace(/^(Airbus|Boeing|Embraer|De Havilland) /, ""));
	if (f.alt) cell("Cruise", altitudeLabel(f.alt));
	if (f.wx) cell("Weather", findWeather(f.wx).name);
	if (f.tag) cell("Purpose", f.tag);

	if (f.task) pass.createDiv({ cls: "bs-pass-task", text: f.task });

	pass.createDiv({ cls: "bs-pass-tear" });
	const bars = pass.createDiv({ cls: "bs-pass-barcode", attr: { "aria-hidden": "true" } });
	let h = hash(f.id);
	for (let i = 0; i < 48; i++) {
		h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0;
		const b = bars.createSpan();
		b.style.flexGrow = String(1 + (h % 4));
		if (i % 2) b.addClass("is-gap");
	}
	return pass;
}

export class BoardingPassModal extends Modal {
	constructor(app: App, private flight: Flight, private onTakeOff: () => void) {
		super(app);
	}
	onOpen(): void {
		this.modalEl.addClass("bs-modal", "bs-pass-modal");
		const c = this.contentEl;
		c.createDiv({ cls: "bs-eyebrow bs-center", text: "Your boarding pass" });
		renderPass(c, this.flight, { status: "Boarding" });
		const btn = c.createEl("button", { cls: "mod-cta bs-board-btn", text: "Take off" });
		btn.onclick = () => {
			this.close();
			this.onTakeOff();
		};
	}
	onClose(): void {
		this.contentEl.empty();
	}
}

/** Shown on arrival: the route, what changed, and a place for a note. */
export class LandedModal extends Modal {
	constructor(app: App, private plugin: BrainstormerPlugin, private flight: Flight) {
		super(app);
	}
	onOpen(): void {
		this.modalEl.addClass("bs-modal", "bs-landed");
		const c = this.contentEl;
		const f = this.flight;
		const to = findAirport(f.to);
		const from = findAirport(f.from);
		const now = Date.now();
		const landed = f.outcome === "landed";
		c.createDiv({ cls: "bs-eyebrow bs-center", text: landed ? "Welcome to" : "Diverted" });
		c.createEl("h2", { cls: "bs-center bs-landed-city", text: landed ? cityOf(f.to) : `${cityOf(f.from)} → ${cityOf(f.to)}` });
		if (from && to) renderGlobe(c.createDiv({ cls: "bs-landed-globe" }), { from, to, t: landed ? 1 : Math.min(1, kmFlown(f, now) / f.km), size: 260, overview: true });

		const grid = c.createDiv({ cls: "bs-stat-row" });
		const stat = (v: string, l: string) => {
			const d = grid.createDiv({ cls: "bs-stat" });
			d.createDiv({ cls: "bs-stat-val", text: v });
			d.createDiv({ cls: "bs-eyebrow", text: l });
		};
		stat(hm(elapsedMs(f, now) / 60_000), "Focused");
		stat(km(kmFlown(f, now)), "Flown");
		const t = totals(this.plugin.store.flights, now);
		const tier = tierFor(t.km);
		stat(tier.current.name, tier.next ? `${km(tier.toNextKm)} to ${tier.next.name}` : "Top tier");

		const before = tierFor(t.km - kmFlown(f, now)).current;
		if (landed && before.name !== tier.current.name) {
			c.createDiv({ cls: "bs-unlock", text: `New card unlocked: ${tier.current.name}. ${tier.current.motto}` });
		}

		new NoteField(c, async (text) => {
			await this.plugin.addNote(f, text);
			this.close();
		}, "How did it go? (saved to your logbook)", "Save note & close");
		const skip = c.createEl("button", { cls: "bs-link", text: "Close" });
		skip.onclick = () => this.close();
	}
	onClose(): void {
		this.contentEl.empty();
	}
}

class NoteField {
	constructor(parent: HTMLElement, onSave: (text: string) => Promise<void>, placeholder: string, label: string) {
		const ta = parent.createEl("textarea", { cls: "bs-note", attr: { placeholder, rows: 4 } });
		const btn = parent.createEl("button", { cls: "mod-cta bs-board-btn", text: label });
		btn.onclick = async () => {
			const text = ta.value.trim();
			if (!text) return;
			btn.disabled = true;
			await onSave(text);
		};
	}
}

export class NoteModal extends Modal {
	constructor(app: App, private title: string, private onSave: (text: string) => Promise<void>) {
		super(app);
	}
	onOpen(): void {
		this.modalEl.addClass("bs-modal");
		this.contentEl.createEl("h3", { text: this.title });
		new NoteField(this.contentEl, async (t) => {
			await this.onSave(t);
			this.close();
		}, "Write a note…", "Save note");
	}
	onClose(): void {
		this.contentEl.empty();
	}
}

export class ConfirmModal extends Modal {
	constructor(app: App, private title: string, private body: string, private cta: string, private onYes: () => void) {
		super(app);
	}
	onOpen(): void {
		this.modalEl.addClass("bs-modal");
		this.contentEl.createEl("h3", { text: this.title });
		this.contentEl.createEl("p", { text: this.body });
		const row = this.contentEl.createDiv({ cls: "modal-button-container" });
		row.createEl("button", { text: "Cancel" }).onclick = () => this.close();
		const yes = row.createEl("button", { cls: "mod-warning", text: this.cta });
		yes.onclick = () => {
			this.close();
			this.onYes();
		};
	}
	onClose(): void {
		this.contentEl.empty();
	}
}
