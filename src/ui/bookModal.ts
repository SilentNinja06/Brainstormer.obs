import { App, Modal, Notice, setIcon } from "obsidian";
import type BrainstormerPlugin from "../main";
import { allAirports, findAirport, type Airport } from "../airports";
import { destinationsFor, routeTo, shuffleRoute, type RouteOption } from "../routes";
import { AIRCRAFT, AUTO, WEATHER, altitudeLabel, estimateRange } from "../perf";
import { hm, km } from "../format";
import { AirportSuggestModal } from "./airportSuggest";
import { DestinationSuggestModal } from "./destinationSuggest";

export interface BookPrefill {
	minutes?: number;
	tag?: string;
	task?: string;
	to?: string;
}

/** Pick a focus length, aircraft and weather, then a destination that fits, then board. */
export class BookModal extends Modal {
	private minutes: number;
	private origin: Airport | undefined;
	private choice: RouteOption | undefined;
	private tag: string | undefined;
	private task = "";
	private aircraft: string;
	private weather: string;
	private options: RouteOption[] = [];
	private pinned: Airport | undefined;
	private listEl!: HTMLElement;
	private boardBtn!: HTMLButtonElement;
	private summaryEl!: HTMLElement;
	private detailEl!: HTMLElement;
	private debounce: number | null = null;

	constructor(app: App, private plugin: BrainstormerPlugin, prefill: BookPrefill = {}) {
		super(app);
		const s = plugin.settings;
		this.minutes = clampMin(prefill.minutes ?? s.defaultMinutes);
		this.origin = plugin.currentLocation();
		this.tag = prefill.tag;
		this.task = prefill.task ?? "";
		this.aircraft = s.defaultAircraft;
		this.weather = s.defaultWeather;
		this.pinned = findAirport(prefill.to);
	}

	onOpen(): void {
		this.modalEl.addClass("bs-modal", "bs-book");
		if (!this.origin) {
			this.renderPickHome();
			return;
		}
		this.render();
	}

	onClose(): void {
		if (this.debounce !== null) window.clearTimeout(this.debounce);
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
					this.pinned = undefined;
					this.render();
				}, "Depart from…").open();
		} else if (this.plugin.store.flights.length) {
			head.createDiv({ cls: "bs-muted", text: "Where your last flight left you" });
		}

		// Duration
		const dur = c.createDiv({ cls: "bs-section" });
		const durHead = dur.createDiv({ cls: "bs-section-head" });
		durHead.createSpan({ cls: "bs-eyebrow", text: "Focus for about" });
		const durVal = durHead.createSpan({ cls: "bs-dur-val", text: hm(this.minutes) });
		const chips = dur.createDiv({ cls: "bs-chips" });
		const chipEls: HTMLElement[] = [];
		const slider = dur.createEl("input", { type: "range", cls: "bs-slider", attr: { min: 15, max: 900, step: 5, "aria-label": "Focus minutes" } });
		const setMinutes = (m: number, fromChip = false) => {
			this.minutes = clampMin(m);
			durVal.setText(hm(this.minutes));
			if (fromChip) slider.value = String(this.minutes);
			chipEls.forEach((el, i) => el.toggleClass("is-active", s.presets[i] === this.minutes));
			this.pinned = undefined;
			this.choice = undefined;
			// Estimating hundreds of routes is quick, but not per slider pixel on a phone.
			if (this.debounce !== null) window.clearTimeout(this.debounce);
			this.debounce = window.setTimeout(() => {
				this.debounce = null;
				this.refreshRoutes();
			}, fromChip ? 0 : 120);
		};
		for (const p of s.presets) {
			const chip = chips.createEl("button", { cls: "bs-chip", text: hm(p) });
			chipEls.push(chip);
			chip.toggleClass("is-active", p === this.minutes);
			chip.onclick = () => setMinutes(p, true);
		}
		chips.after(slider);
		slider.value = String(this.minutes);
		slider.oninput = () => setMinutes(Number(slider.value));

		// Aircraft + weather
		const cabin = c.createDiv({ cls: "bs-section bs-cabin" });
		const acWrap = cabin.createDiv({ cls: "bs-field" });
		acWrap.createDiv({ cls: "bs-eyebrow", text: "Aircraft" });
		const acSel = acWrap.createEl("select", { cls: "dropdown bs-select" });
		acSel.createEl("option", { value: AUTO, text: "Automatic (by route)" });
		for (const a of AIRCRAFT) acSel.createEl("option", { value: a.id, text: a.name });
		acSel.value = this.aircraft;
		acSel.onchange = () => {
			this.aircraft = acSel.value;
			this.refreshRoutes();
		};
		const wxWrap = cabin.createDiv({ cls: "bs-field" });
		wxWrap.createDiv({ cls: "bs-eyebrow", text: "Weather" });
		const wxSel = wxWrap.createEl("select", { cls: "dropdown bs-select" });
		for (const w of WEATHER) wxSel.createEl("option", { value: w.id, text: w.name });
		wxSel.value = this.weather;
		wxSel.onchange = () => {
			this.weather = wxSel.value;
			this.refreshRoutes();
		};

		// Destinations
		const dest = c.createDiv({ cls: "bs-section" });
		const destHead = dest.createDiv({ cls: "bs-section-head" });
		destHead.createSpan({ cls: "bs-eyebrow", text: "Destination · shortest first" });
		const tools = destHead.createDiv({ cls: "bs-tools" });
		const shuffle = tools.createEl("button", { cls: "clickable-icon bs-icon-btn", attr: { "aria-label": "Surprise me" } });
		setIcon(shuffle, "shuffle");
		shuffle.onclick = () => {
			const pick = shuffleRoute(this.options);
			if (pick) this.select(pick);
		};
		const search = tools.createEl("button", { cls: "clickable-icon bs-icon-btn", attr: { "aria-label": "Fly somewhere specific" } });
		setIcon(search, "search");
		search.onclick = () =>
			new DestinationSuggestModal(this.app, origin, this.aircraft, this.weather, (o) => {
				this.pinned = o.to;
				this.minutes = clampMin(o.minutes);
				slider.value = String(this.minutes);
				durVal.setText(hm(this.minutes));
				chipEls.forEach((el, i) => el.toggleClass("is-active", s.presets[i] === this.minutes));
				this.refreshRoutes();
			}).open();
		this.listEl = dest.createDiv({ cls: "bs-dest-list" });
		this.detailEl = dest.createDiv({ cls: "bs-route-detail" });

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
	}

	private refreshRoutes(): void {
		const s = this.plugin.settings;
		const origin = this.origin!;
		this.options = destinationsFor(origin, allAirports(), {
			minutes: this.minutes,
			tolerance: s.tolerance,
			includeMedium: s.includeMedium,
			limit: 12,
			aircraft: this.aircraft,
			weather: this.weather,
		});
		// A hand-picked destination stays chosen (re-estimated for the new aircraft/weather).
		const keep = this.pinned ?? this.choice?.to;
		this.choice = undefined;
		if (keep) {
			const o = routeTo(origin, keep, this.aircraft, this.weather, this.minutes);
			if (o) {
				this.options = this.options.filter((x) => x.to.iata !== o.to.iata);
				this.options.push(o);
				this.options.sort((x, y) => x.minutes - y.minutes);
				this.choice = o;
			} else if (this.pinned) {
				new Notice(`${keep.city} is out of range for that aircraft.`);
				this.pinned = undefined;
			}
		}
		if (!this.choice) this.choice = [...this.options].sort((x, y) => x.offMin - y.offMin)[0];
		this.renderList();
	}

	private select(o: RouteOption): void {
		this.choice = o;
		this.renderList();
	}

	private renderList(): void {
		const list = this.listEl;
		list.empty();
		if (!this.options.length) list.createDiv({ cls: "bs-muted", text: "No airports in range for that aircraft. Try Automatic." });
		for (const o of this.options) {
			const row = list.createEl("button", { cls: "bs-dest" });
			row.toggleClass("is-active", this.choice?.to.iata === o.to.iata);
			row.createSpan({ cls: "bs-code", text: o.to.iata });
			const t = row.createDiv({ cls: "bs-dest-text" });
			t.createDiv({ cls: "bs-dest-city", text: o.to.city });
			t.createDiv({ cls: "bs-muted", text: `${hm(o.minutes)} · ${o.to.country}` });
			row.onclick = () => {
				this.pinned = undefined;
				this.select(o);
			};
		}
		const c = this.choice;
		this.detailEl.empty();
		if (c) {
			const e = c.est;
			const wind = Math.round(e.windKt);
			const windText = Math.abs(wind) < 5 ? "light winds" : wind > 0 ? `${wind} kt tailwind` : `${-wind} kt headwind`;
			this.detailEl.setText(`${e.aircraft.name} · ${km(c.km)} · ${altitudeLabel(e.cruiseFt)} · ${windText} · ${hm(e.airMin)} in the air`);
			const range = estimateRange(this.origin!, c.to, e.aircraft.id, e.weather.id);
			if (range && Math.round(range[1]) - Math.round(range[0]) >= 2) {
				this.detailEl.createDiv({ text: `Usually ${hm(range[0])}–${hm(range[1])} gate to gate, depending on the day's winds and traffic.` });
			}
		}
		this.summaryEl?.setText(c ? `${this.origin!.iata} → ${c.to.iata} · ${hm(c.minutes)} gate to gate` : "");
		if (this.boardBtn) this.boardBtn.disabled = !c;
	}

	private async board(): Promise<void> {
		if (!this.choice || !this.origin) return;
		this.boardBtn.disabled = true;
		await this.plugin.board({
			from: this.origin,
			to: this.choice.to,
			est: this.choice.est,
			tag: this.tag,
			task: this.task.trim() || undefined,
		});
		this.close();
	}
}

function clampMin(m: number): number {
	if (!Number.isFinite(m)) return 45;
	return Math.max(5, Math.min(1200, Math.round(m)));
}
