import { App, Modal, Notice, setIcon } from "obsidian";
import type BrainstormerPlugin from "../main";
import { allAirports, findAirport, type Airport } from "../airports";
import { destinationsFor, shuffleRoute, type RouteOption } from "../routes";
import { hm, km } from "../format";
import { AirportSuggestModal } from "./airportSuggest";

export interface BookPrefill {
	minutes?: number;
	tag?: string;
	task?: string;
	to?: string;
}

/** Pick a focus length, then a destination that fits it, then board. */
export class BookModal extends Modal {
	private minutes: number;
	private origin: Airport | undefined;
	private choice: RouteOption | undefined;
	private tag: string | undefined;
	private task = "";
	private options: RouteOption[] = [];
	private listEl!: HTMLElement;
	private boardBtn!: HTMLButtonElement;
	private summaryEl!: HTMLElement;

	constructor(app: App, private plugin: BrainstormerPlugin, prefill: BookPrefill = {}) {
		super(app);
		const s = plugin.settings;
		this.minutes = clampMin(prefill.minutes ?? s.defaultMinutes);
		this.origin = plugin.currentLocation();
		this.tag = prefill.tag;
		this.task = prefill.task ?? "";
		this.pendingTo = prefill.to;
	}
	private pendingTo: string | undefined;

	onOpen(): void {
		this.modalEl.addClass("bs-modal", "bs-book");
		if (!this.origin) {
			this.renderPickHome();
			return;
		}
		this.render();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private renderPickHome(): void {
		const c = this.contentEl;
		c.empty();
		c.createEl("h2", { text: "Where's home?" });
		c.createEl("p", { cls: "bs-muted", text: "Your first flight leaves from your home airport. You can change it later in settings." });
		const btn = c.createEl("button", { cls: "mod-cta", text: "Choose home airport" });
		btn.onclick = () =>
			new AirportSuggestModal(this.app, async (a) => {
				this.plugin.settings.homeAirport = a.iata;
				await this.plugin.saveSettings();
				this.origin = a;
				this.render();
			}).open();
	}

	private render(): void {
		const c = this.contentEl;
		c.empty();
		const s = this.plugin.settings;
		const origin = this.origin!;

		const head = c.createDiv({ cls: "bs-book-head" });
		head.createDiv({ cls: "bs-eyebrow", text: "Departing" });
		const from = head.createDiv({ cls: "bs-book-from" });
		from.createSpan({ cls: "bs-code bs-code-lg", text: origin.iata });
		from.createSpan({ cls: "bs-book-city", text: origin.city });
		if (s.allowRelocate) {
			const change = from.createEl("button", { cls: "clickable-icon bs-icon-btn", attr: { "aria-label": "Change departure airport" } });
			setIcon(change, "pencil");
			change.onclick = () =>
				new AirportSuggestModal(this.app, (a) => {
					this.origin = a;
					this.choice = undefined;
					this.render();
				}, "Depart from…").open();
		} else if (this.plugin.store.flights.length) {
			head.createDiv({ cls: "bs-muted", text: "Where your last flight left you" });
		}

		// Duration
		const dur = c.createDiv({ cls: "bs-section" });
		const durHead = dur.createDiv({ cls: "bs-section-head" });
		durHead.createSpan({ cls: "bs-eyebrow", text: "Focus for" });
		const durVal = durHead.createSpan({ cls: "bs-dur-val", text: hm(this.minutes) });
		const chips = dur.createDiv({ cls: "bs-chips" });
		const chipEls: HTMLElement[] = [];
		for (const p of s.presets) {
			const chip = chips.createEl("button", { cls: "bs-chip", text: hm(p) });
			chipEls.push(chip);
			chip.toggleClass("is-active", p === this.minutes);
			chip.onclick = () => setMinutes(p, true);
		}
		const slider = dur.createEl("input", { type: "range", cls: "bs-slider", attr: { min: 5, max: 360, step: 5, "aria-label": "Focus minutes" } });
		slider.value = String(this.minutes);
		const setMinutes = (m: number, fromChip = false) => {
			this.minutes = clampMin(m);
			durVal.setText(hm(this.minutes));
			if (fromChip) slider.value = String(this.minutes);
			chipEls.forEach((el, i) => el.toggleClass("is-active", s.presets[i] === this.minutes));
			this.refreshRoutes();
		};
		slider.oninput = () => setMinutes(Number(slider.value));

		// Destinations
		const dest = c.createDiv({ cls: "bs-section" });
		const destHead = dest.createDiv({ cls: "bs-section-head" });
		destHead.createSpan({ cls: "bs-eyebrow", text: "Destination" });
		const tools = destHead.createDiv({ cls: "bs-tools" });
		const shuffle = tools.createEl("button", { cls: "clickable-icon bs-icon-btn", attr: { "aria-label": "Surprise me" } });
		setIcon(shuffle, "shuffle");
		shuffle.onclick = () => {
			const pick = shuffleRoute(this.options.slice(0, Math.max(3, this.options.length)));
			if (pick) this.select(pick);
		};
		const search = tools.createEl("button", { cls: "clickable-icon bs-icon-btn", attr: { "aria-label": "Fly somewhere specific" } });
		setIcon(search, "search");
		search.onclick = () =>
			new AirportSuggestModal(this.app, (a) => {
				if (a.iata === origin.iata) return new Notice("That's where you are.");
				const opt = this.optionFor(a);
				this.minutes = clampMin(Math.round(opt.km / s.cruiseKmh * 60));
				slider.value = String(Math.min(360, this.minutes));
				durVal.setText(hm(this.minutes));
				chipEls.forEach((el, i) => el.toggleClass("is-active", s.presets[i] === this.minutes));
				this.refreshRoutes();
				this.select(opt);
			}, "Fly to…").open();
		this.listEl = dest.createDiv({ cls: "bs-dest-list" });

		// Purpose
		const purpose = c.createDiv({ cls: "bs-section" });
		purpose.createDiv({ cls: "bs-eyebrow", text: "Flying for" });
		const tagRow = purpose.createDiv({ cls: "bs-chips" });
		const tagEls: HTMLElement[] = [];
		for (const t of s.tags) {
			const chip = tagRow.createEl("button", { cls: "bs-chip", text: t });
			tagEls.push(chip);
			chip.toggleClass("is-active", t === this.tag);
			chip.onclick = () => {
				this.tag = this.tag === t ? undefined : t;
				tagEls.forEach((el, i) => el.toggleClass("is-active", s.tags[i] === this.tag));
			};
		}
		const input = purpose.createEl("input", { type: "text", cls: "bs-input", attr: { placeholder: "What will you work on? (optional)" } });
		input.value = this.task;
		input.oninput = () => (this.task = input.value);

		// Board
		const foot = c.createDiv({ cls: "bs-book-foot" });
		this.summaryEl = foot.createDiv({ cls: "bs-muted" });
		this.boardBtn = foot.createEl("button", { cls: "mod-cta bs-board-btn", text: "Book my flight" });
		this.boardBtn.onclick = () => this.board();

		this.refreshRoutes();
		if (this.pendingTo) {
			const a = findAirport(this.pendingTo);
			this.pendingTo = undefined;
			if (a && a.iata !== origin.iata) this.select(this.optionFor(a));
		}
	}

	private optionFor(a: Airport): RouteOption {
		const existing = this.options.find((o) => o.to.iata === a.iata);
		if (existing) return existing;
		const [opt] = destinationsFor(this.origin!, [a], {
			minutes: this.minutes,
			cruiseKmh: this.plugin.settings.cruiseKmh,
			tolerance: 10,
			includeMedium: true,
			limit: 1,
		});
		return opt;
	}

	private refreshRoutes(): void {
		const s = this.plugin.settings;
		this.options = destinationsFor(this.origin!, allAirports(), {
			minutes: this.minutes,
			cruiseKmh: s.cruiseKmh,
			tolerance: s.tolerance,
			includeMedium: s.includeMedium,
			limit: 12,
		});
		if (this.choice && !this.options.some((o) => o.to.iata === this.choice!.to.iata)) {
			// keep a hand-picked destination visible at the top
			this.options.unshift(this.choice);
		}
		if (!this.choice && this.options.length) this.choice = this.options[0];
		this.renderList();
	}

	private select(o: RouteOption): void {
		this.choice = o;
		if (!this.options.includes(o)) this.options.unshift(o);
		this.renderList();
	}

	private renderList(): void {
		const list = this.listEl;
		list.empty();
		for (const o of this.options) {
			const row = list.createEl("button", { cls: "bs-dest" });
			row.toggleClass("is-active", this.choice?.to.iata === o.to.iata);
			row.createSpan({ cls: "bs-code", text: o.to.iata });
			const t = row.createDiv({ cls: "bs-dest-text" });
			t.createDiv({ cls: "bs-dest-city", text: o.to.city });
			t.createDiv({ cls: "bs-muted", text: `${o.to.country} · ${km(o.km)}` });
			row.onclick = () => this.select(o);
		}
		const c = this.choice;
		this.summaryEl?.setText(c ? `${this.origin!.iata} → ${c.to.iata} · ${hm(this.minutes)}` : "");
		if (this.boardBtn) this.boardBtn.disabled = !c;
	}

	private async board(): Promise<void> {
		if (!this.choice || !this.origin) return;
		this.boardBtn.disabled = true;
		await this.plugin.board({
			from: this.origin,
			to: this.choice.to,
			km: this.choice.km,
			minutes: this.minutes,
			tag: this.tag,
			task: this.task.trim() || undefined,
		});
		this.close();
	}
}

function clampMin(m: number): number {
	if (!Number.isFinite(m)) return 25;
	return Math.max(1, Math.min(600, Math.round(m)));
}
