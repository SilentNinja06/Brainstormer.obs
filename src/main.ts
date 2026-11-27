import { Notice, Platform, Plugin, WorkspaceLeaf } from "obsidian";
import { allAirports, findAirport, type Airport } from "./airports";
import { destinationsFor, routeTo, shuffleRoute } from "./routes";
import type { Estimate } from "./perf";
import { currentFlight, isPaused, overdue, remainingMs, routeProgress, type Flight } from "./flights";
import { renderGlobe, renderLocationGlobe } from "./ui/globe";
import { newId, type BoardRecord, type LogRecord } from "./log";
import { currentAirport } from "./stats";
import { FlightStore } from "./store";
import { BrainstormerSettingTab, mergeSettings, type Settings } from "./settings";
import { chime, runShortcut } from "./cabin";
import { cityOf, clock, randomSeat } from "./format";
import { BookModal, type BookPrefill } from "./ui/bookModal";
import { BoardingPassModal, ConfirmModal, LandedModal, NoteModal } from "./ui/modals";
import { DECK_VIEW, DeckView } from "./ui/deckView";
import { activeStatus, locationStatus, type BrainstormerApi } from "./api";
import { openViewOnStartup } from "./startup";
import { LOGBOOK_VIEW, LogbookView } from "./ui/logbookView";

interface PluginData {
	settings?: unknown;
	/** Records not yet confirmed on disk. A safety queue, not the source of truth. */
	pending?: LogRecord[];
}

export interface BoardRequest {
	from: Airport;
	to: Airport;
	/** The route estimate: aircraft, weather, block time and phase plan. */
	est: Estimate;
	tag?: string;
	task?: string;
	/** Started from a Shortcut: don't call the board Shortcut back. */
	fromShortcut?: boolean;
}

const DEVICE_KEY = "brainstormer-device-id";

export default class BrainstormerPlugin extends Plugin {
	settings!: Settings;
	store!: FlightStore;
	/** Read-only status for other plugins; see src/api.ts. */
	api!: BrainstormerApi;
	private data: PluginData = {};
	private device = "";
	private statusEl: HTMLElement | null = null;
	/** Endings already being written, so the 1 s tick doesn't double-append. */
	private ending = new Set<string>();

	async onload(): Promise<void> {
		const raw = (await this.loadData()) as PluginData | null;
		this.data = raw && typeof raw === "object" ? raw : {};
		this.settings = mergeSettings(this.data.settings);
		this.device = this.deviceId();

		const pending = Array.isArray(this.data.pending) ? this.data.pending.filter((r) => r && typeof r.id === "string") : [];
		this.store = new FlightStore(this.app, () => this.settings.logPath, pending, async (p) => {
			this.data.pending = p;
			await this.persist();
		});

		this.api = {
			version: 1,
			activeFlight: () => activeStatus(this.store.flights, Date.now()),
			location: () => locationStatus(this.store.flights, this.settings.homeAirport),
			onChange: (cb) => this.store.onChange(cb),
			openBook: () => this.openBook(),
			openDeck: () => void this.openView(DECK_VIEW),
			renderGlobe: (el, size) => this.drawGlobe(el, Math.max(120, Math.min(600, Math.round(size)))),
		};

		this.registerView(DECK_VIEW, (leaf) => new DeckView(leaf, this));
		this.registerView(LOGBOOK_VIEW, (leaf) => new LogbookView(leaf, this));
		// Open on startup (this device, and only without a dashboard installed).
		this.app.workspace.onLayoutReady(() => void openViewOnStartup(this.app, "brainstormer", DECK_VIEW));
		this.addSettingTab(new BrainstormerSettingTab(this.app, this));

		this.addRibbonIcon("plane", "Brainstormer: flight deck", () => {
			if (currentFlight(this.store.flights)) void this.openView(DECK_VIEW);
			else this.openBook();
		});

		this.addCommand({ id: "book", name: "Book a flight", callback: () => this.openBook() });
		this.addCommand({ id: "deck", name: "Open flight deck", callback: () => void this.openView(DECK_VIEW) });
		this.addCommand({ id: "logbook", name: "Open logbook", callback: () => void this.openView(LOGBOOK_VIEW) });
		this.addCommand({
			id: "pause",
			name: "Pause or resume current flight",
			checkCallback: (checking) => {
				const f = currentFlight(this.store.flights);
				if (!f) return false;
				if (!checking) void this.togglePause(f);
				return true;
			},
		});
		this.addCommand({
			id: "note",
			name: "Add note to current flight",
			checkCallback: (checking) => {
				const f = currentFlight(this.store.flights);
				if (!f) return false;
				if (!checking) this.openNote(f);
				return true;
			},
		});
		this.addCommand({
			id: "divert",
			name: "End current flight early (divert)",
			checkCallback: (checking) => {
				const f = currentFlight(this.store.flights);
				if (!f) return false;
				if (!checking) this.confirmDivert(f);
				return true;
			},
		});

		// obsidian://brainstormer?action=book&min=45&tag=Writing
		// obsidian://brainstormer?action=board&min=45[&to=CDG][&tag=…][&task=…][&source=shortcut]
		// obsidian://brainstormer?action=deck | logbook
		this.registerObsidianProtocolHandler("brainstormer", (p) => void this.handleUri(p));

		this.statusEl = this.addStatusBarItem();
		this.statusEl.addClass("bs-statusbar");
		this.statusEl.onClickEvent(() => void this.openView(DECK_VIEW));

		this.app.workspace.onLayoutReady(async () => {
			await this.store.load();
			const onFile = (path: string) => {
				if (path === this.store.path) void this.store.load();
			};
			this.registerEvent(this.app.vault.on("modify", (f) => onFile(f.path)));
			this.registerEvent(this.app.vault.on("create", (f) => onFile(f.path)));
			this.registerEvent(this.app.vault.on("delete", (f) => onFile(f.path)));
			this.registerEvent(this.app.vault.on("rename", (f, old) => (onFile(f.path), onFile(old))));
			this.registerInterval(window.setInterval(() => this.tick(), 1000));
			this.tick();
		});
	}

	onunload(): void {
		this.store?.dispose();
	}

	// ── persistence ─────────────────────────────────────────────────────────

	private async persist(): Promise<void> {
		this.data.settings = this.settings;
		await this.saveData(this.data);
	}

	async saveSettings(): Promise<void> {
		await this.persist();
	}

	/** Per-device id (local storage, so it isn't shared through settings sync). */
	private deviceId(): string {
		const existing = this.app.loadLocalStorage(DEVICE_KEY);
		if (typeof existing === "string" && existing) return existing;
		const id = newId("dev");
		this.app.saveLocalStorage(DEVICE_KEY, id);
		return id;
	}

	// ── state helpers ───────────────────────────────────────────────────────

	/** Where the next flight departs from: wherever the last one left you. */
	currentLocation(): Airport | undefined {
		return findAirport(currentAirport(this.store.flights, this.settings.homeAirport));
	}

	/** The last few landed legs, oldest first, for the journey trail. */
	journeyTrail(n = 5): [Airport, Airport][] {
		const legs: [Airport, Airport][] = [];
		for (const f of this.store.flights) {
			if (f.outcome !== "landed") continue;
			const a = findAirport(f.from);
			const b = findAirport(f.to);
			if (a && b) legs.push([a, b]);
		}
		return legs.slice(-n);
	}

	/** Draw the globe into `el`: the flight in progress, or where you are with
	 * your recent journey. Returns false when there's nothing to show yet. */
	drawGlobe(el: HTMLElement, size: number): boolean {
		const f = currentFlight(this.store.flights);
		if (f) {
			const from = findAirport(f.from);
			const to = findAirport(f.to);
			if (!from || !to) return false;
			renderGlobe(el, { from, to, t: routeProgress(f, Date.now()), size, airports: true });
			return true;
		}
		const here = this.currentLocation();
		if (!here) return false;
		renderLocationGlobe(el, { here, size, trail: this.journeyTrail() });
		return true;
	}

	private tick(): void {
		const now = Date.now();
		for (const { flight, at } of overdue(this.store.flights, now)) {
			if (this.ending.has(flight.id)) continue;
			void this.land(flight, at);
		}
		this.refreshStatusBar();
	}

	refreshStatusBar(): void {
		if (!this.statusEl) return;
		const f = currentFlight(this.store.flights);
		if (!f || !this.settings.statusBar || Platform.isMobile) {
			this.statusEl.empty();
			this.statusEl.hide();
			return;
		}
		this.statusEl.show();
		this.statusEl.setText(`✈ ${f.to} ${isPaused(f) ? "paused" : clock(remainingMs(f, Date.now()))}`);
	}

	// ── actions ─────────────────────────────────────────────────────────────

	openBook(prefill: BookPrefill = {}): void {
		const active = currentFlight(this.store.flights);
		if (active) {
			new Notice(`You're already flying to ${cityOf(active.to)}.`);
			void this.openView(DECK_VIEW);
			return;
		}
		new BookModal(this.app, this, prefill).open();
	}

	async openView(type: string): Promise<void> {
		const ws = this.app.workspace;
		let leaf: WorkspaceLeaf | null = ws.getLeavesOfType(type)[0] ?? null;
		if (!leaf) {
			leaf = Platform.isMobile ? ws.getLeaf(true) : ws.getRightLeaf(false) ?? ws.getLeaf(true);
			await leaf.setViewState({ type, active: true });
		}
		ws.revealLeaf(leaf);
	}

	async board(req: BoardRequest): Promise<void> {
		const id = newId("f");
		const rec: BoardRecord = {
			id,
			t: "board",
			f: id,
			at: new Date().toISOString(),
			from: req.from.iata,
			to: req.to.iata,
			km: Math.round(req.est.km),
			min: Math.round(req.est.blockMin),
			seat: randomSeat(),
			dev: this.device,
			ac: req.est.aircraft.id,
			wx: req.est.weather.id,
			alt: Math.round(req.est.cruiseFt),
			plan: req.est.plan.map(([p, m, k]) => [p, m, k]),
		};
		if (req.tag) rec.tag = req.tag;
		if (req.task) rec.task = req.task;
		const ok = await this.store.append(rec);
		if (!ok) new Notice("Boarded. The flight log isn't writable right now, so this flight is queued and will be saved when it is.", 8000);
		const flight = this.store.flights.find((f) => f.id === id);
		if (!req.fromShortcut && this.settings.boardShortcut) runShortcut(this.settings.boardShortcut, String(rec.min));
		await this.openView(DECK_VIEW);
		if (flight) new BoardingPassModal(this.app, flight, () => void this.openView(DECK_VIEW)).open();
	}

	async togglePause(f: Flight): Promise<void> {
		const t = isPaused(f) ? "resume" : "pause";
		await this.store.append({ id: newId(t[0]), t, f: f.id, at: new Date().toISOString() });
	}

	async land(f: Flight, at: number): Promise<void> {
		this.ending.add(f.id);
		try {
			await this.store.append({ id: `end:${f.id}`, t: "land", f: f.id, at: new Date(at).toISOString() });
			const landed = this.store.flights.find((x) => x.id === f.id);
			if (!landed || landed.outcome !== "landed") return;
			const fresh = Date.now() - at < 10 * 60_000;
			if (fresh) {
				if (this.settings.chime) chime();
				if (this.settings.landShortcut) runShortcut(this.settings.landShortcut, landed.to);
				new LandedModal(this.app, this, landed).open();
			} else {
				new Notice(`Landed in ${cityOf(landed.to)} while you were away.`);
			}
		} finally {
			this.ending.delete(f.id);
		}
	}

	confirmDivert(f: Flight): void {
		new ConfirmModal(
			this.app,
			"Divert this flight?",
			`You'll land early and get credit for the distance flown so far. The flight to ${cityOf(f.to)} ends now.`,
			"Divert",
			() => void this.divert(f),
		).open();
	}

	private async divert(f: Flight): Promise<void> {
		this.ending.add(f.id);
		try {
			await this.store.append({ id: `end:${f.id}`, t: "divert", f: f.id, at: new Date().toISOString() });
			const ended = this.store.flights.find((x) => x.id === f.id);
			if (this.settings.landShortcut) runShortcut(this.settings.landShortcut, f.from);
			if (ended) new LandedModal(this.app, this, ended).open();
		} finally {
			this.ending.delete(f.id);
		}
	}

	openNote(f: Flight): void {
		new NoteModal(this.app, `Note · ${f.from} → ${f.to}`, (text) => this.addNote(f, text)).open();
	}

	async addNote(f: Flight, text: string): Promise<void> {
		await this.store.append({ id: newId("n"), t: "note", f: f.id, at: new Date().toISOString(), text });
	}

	confirmVoid(f: Flight): void {
		new ConfirmModal(
			this.app,
			"Remove this flight?",
			"It disappears from your logbook and totals. The record stays in the log file, so this can be undone by deleting the matching \"void\" line.",
			"Remove",
			() => void this.store.append({ id: `void:${f.id}`, t: "void", f: f.id, at: new Date().toISOString() }),
		).open();
	}

	private async handleUri(p: Record<string, string>): Promise<void> {
		const action = p.action ?? "deck";
		const min = p.min ? Number(p.min) : undefined;
		if (action === "deck") return void this.openView(DECK_VIEW);
		if (action === "logbook") return void this.openView(LOGBOOK_VIEW);
		if (action === "book") return this.openBook({ minutes: min, tag: p.tag, task: p.task, to: p.to });
		if (action === "board") {
			if (currentFlight(this.store.flights)) return void this.openView(DECK_VIEW);
			const from = this.currentLocation();
			if (!from || !min || !Number.isFinite(min)) return this.openBook({ minutes: min, tag: p.tag, task: p.task, to: p.to });
			const s = this.settings;
			const chosen = findAirport(p.to);
			const aircraft = p.aircraft || s.defaultAircraft;
			const weather = p.weather || s.defaultWeather;
			const options = destinationsFor(from, allAirports(), {
				minutes: min,
				tolerance: s.tolerance,
				includeMedium: s.includeMedium,
				limit: 12,
				aircraft,
				weather,
			});
			// Closest fits first, so a Shortcut's timer for `min` minutes lands with the flight.
			const best = [...options].sort((a, b) => a.offMin - b.offMin).slice(0, 3);
			const route =
				chosen && chosen.iata !== from.iata ? routeTo(from, chosen, aircraft, weather, min) : shuffleRoute(best) ?? null;
			if (!route) return this.openBook({ minutes: min, to: p.to });
			await this.board({ from, to: route.to, est: route.est, tag: p.tag, task: p.task, fromShortcut: p.source === "shortcut" });
		}
	}
}
