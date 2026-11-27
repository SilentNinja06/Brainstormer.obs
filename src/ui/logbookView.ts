import { ItemView, Menu, setIcon, WorkspaceLeaf } from "obsidian";
import type BrainstormerPlugin from "../main";
import { findAirport } from "../airports";
import { elapsedMs, type Flight } from "../flights";
import { cityOf, dateShort, hm, km } from "../format";
import { tierFor, totals, TIERS } from "../stats";
import { renderPass } from "./modals";

export const LOGBOOK_VIEW = "brainstormer-logbook";

/** Miles, cards, and every flight you've taken. */
export class LogbookView extends ItemView {
	private unsub: (() => void) | null = null;
	private expanded: string | null = null;
	private showAll = false;

	constructor(leaf: WorkspaceLeaf, private plugin: BrainstormerPlugin) {
		super(leaf);
	}
	getViewType(): string {
		return LOGBOOK_VIEW;
	}
	getDisplayText(): string {
		return "Logbook";
	}
	getIcon(): string {
		return "book-open";
	}
	async onOpen(): Promise<void> {
		this.contentEl.addClass("bs-logbook");
		this.unsub = this.plugin.store.onChange(() => this.render());
		this.render();
	}
	async onClose(): Promise<void> {
		this.unsub?.();
	}

	private render(): void {
		const c = this.contentEl;
		c.empty();
		const store = this.plugin.store;
		const flights = store.flights;
		const now = Date.now();
		const t = totals(flights, now, (code) => findAirport(code)?.country);
		const tier = tierFor(t.km);

		if (store.badLines > 0) {
			c.createDiv({
				cls: "bs-warn",
				text: `${store.badLines} line${store.badLines === 1 ? "" : "s"} in ${store.path} couldn't be read. They're left untouched.`,
			});
		}

		// Card
		const hero = c.createDiv({ cls: "bs-hero" });
		if (t.firstAt) {
			const days = Math.max(1, Math.ceil((now - t.firstAt) / 86_400_000));
			hero.createDiv({ cls: "bs-muted", text: `Flying for ${days} day${days === 1 ? "" : "s"}` });
		}
		const card = hero.createDiv({ cls: `bs-card bs-card-${tier.current.art}` });
		card.createDiv({ cls: "bs-card-name", text: tier.current.name });
		card.createDiv({ cls: "bs-card-motto", text: tier.current.motto });
		card.onclick = () => this.showTiers(card, t.km);

		const prog = hero.createDiv({ cls: "bs-tier-progress" });
		const bar = prog.createDiv({ cls: "bs-progress" });
		bar.createDiv({ cls: "bs-progress-fill" }).style.width = `${(tier.pct * 100).toFixed(1)}%`;
		const nums = prog.createDiv({ cls: "bs-deck-nums" });
		const l = nums.createDiv();
		l.createDiv({ cls: "bs-stat-val", text: km(t.km) });
		l.createDiv({ cls: "bs-eyebrow", text: "Total distance" });
		const r = nums.createDiv({ cls: "bs-right" });
		r.createDiv({ cls: "bs-stat-val", text: tier.next ? km(tier.toNextKm) : "—" });
		r.createDiv({ cls: "bs-eyebrow", text: tier.next ? `To ${tier.next.name}` : "Top tier reached" });

		// Stats
		const grid = c.createDiv({ cls: "bs-stat-grid" });
		const stat = (v: string, label: string) => {
			const d = grid.createDiv({ cls: "bs-stat" });
			d.createDiv({ cls: "bs-stat-val", text: v });
			d.createDiv({ cls: "bs-eyebrow", text: label });
		};
		stat(`${t.aroundEarth.toFixed(t.aroundEarth < 10 ? 2 : 1)}×`, "Around Earth");
		stat(hm(t.focusMin), "Focused");
		stat(String(t.landed), "Landings");
		stat(String(t.streakDays), "Day streak");
		stat(String(t.airports), "Airports");
		stat(String(t.countries), "Countries");
		if (t.longest) stat(`${t.longest.from}–${t.longest.to}`, `Longest · ${hm(t.longest.min)}`);

		if (t.byTag.length) {
			c.createDiv({ cls: "bs-eyebrow bs-gap", text: "Focus by purpose" });
			const tags = c.createDiv({ cls: "bs-tags" });
			const max = t.byTag[0].min || 1;
			for (const row of t.byTag) {
				const tr = tags.createDiv({ cls: "bs-tag-row" });
				tr.createSpan({ text: row.tag });
				const b = tr.createDiv({ cls: "bs-tag-bar" });
				b.createDiv().style.width = `${(row.min / max) * 100}%`;
				tr.createSpan({ cls: "bs-muted", text: hm(row.min) });
			}
		}

		// History
		const histHead = c.createDiv({ cls: "bs-section-head bs-gap" });
		histHead.createSpan({ cls: "bs-eyebrow", text: "Flight history" });
		const book = histHead.createEl("button", { cls: "mod-cta", text: "Book a flight" });
		book.onclick = () => this.plugin.openBook();
		const list = c.createDiv({ cls: "bs-history" });
		const past = [...flights].reverse();
		if (!past.length) list.createDiv({ cls: "bs-muted bs-center", text: "No flights yet. Your first one is a tap away." });
		const shown = this.showAll ? past : past.slice(0, 30);
		for (const f of shown) this.renderRow(list, f, now);
		if (past.length > shown.length) {
			const more = c.createEl("button", { cls: "bs-link", text: `Show all ${past.length} flights` });
			more.onclick = () => {
				this.showAll = true;
				this.render();
			};
		}
	}

	private renderRow(list: HTMLElement, f: Flight, now: number): void {
		const row = list.createDiv({ cls: `bs-hist bs-hist-${f.outcome}` });
		const main = row.createDiv({ cls: "bs-hist-main" });
		main.createSpan({ cls: "bs-code", text: f.from });
		main.createSpan({ cls: "bs-muted", text: "→" });
		main.createSpan({ cls: "bs-code", text: f.to });
		const info = main.createDiv({ cls: "bs-hist-info" });
		info.createDiv({ text: `${cityOf(f.to)}${f.tag ? ` · ${f.tag}` : ""}` });
		info.createDiv({ cls: "bs-muted", text: `${dateShort(f.boardedAt)} · ${hm(elapsedMs(f, now) / 60_000)} · ${f.outcome}` });
		const more = main.createEl("button", { cls: "clickable-icon bs-icon-btn", attr: { "aria-label": "Flight options" } });
		setIcon(more, "more-vertical");
		more.onclick = (ev) => {
			ev.stopPropagation();
			const m = new Menu();
			m.addItem((i) => i.setTitle("Add note").setIcon("notebook-pen").onClick(() => this.plugin.openNote(f)));
			m.addItem((i) =>
				i.setTitle("Remove from logbook").setIcon("trash").onClick(() => this.plugin.confirmVoid(f)),
			);
			m.showAtMouseEvent(ev);
		};
		main.onclick = () => {
			this.expanded = this.expanded === f.id ? null : f.id;
			this.render();
		};
		if (this.expanded === f.id) {
			const d = row.createDiv({ cls: "bs-hist-detail" });
			renderPass(d, f, { status: f.outcome === "active" ? "In flight" : f.outcome === "landed" ? "Landed" : "Diverted" });
			for (const n of f.notes) {
				const note = d.createDiv({ cls: "bs-hist-note" });
				note.createDiv({ cls: "bs-eyebrow", text: dateShort(n.at) });
				note.createDiv({ text: n.text });
			}
		}
	}

	private showTiers(anchor: HTMLElement, total: number): void {
		const m = new Menu();
		for (const t of TIERS) {
			m.addItem((i) =>
				i
					.setTitle(`${t.name} · ${km(t.km)}`)
					.setIcon(total >= t.km ? "check" : "lock")
					.setDisabled(total < t.km),
			);
		}
		const r = anchor.getBoundingClientRect();
		m.showAtPosition({ x: r.left + r.width / 2, y: r.bottom });
	}
}
