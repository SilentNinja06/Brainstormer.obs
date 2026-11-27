import { App, PluginSettingTab, Setting } from "obsidian";
import type BrainstormerPlugin from "./main";
import { findAirport } from "./airports";
import { AirportSuggestModal } from "./ui/airportSuggest";
import { AIRCRAFT, AUTO, WEATHER } from "./perf";
import { startupSetting } from "./startup";

export interface Settings {
	/** IATA code; "" until the user picks one. */
	homeAirport: string;
	/** Off (default): every flight departs from where the last one landed, so
	 * the logbook reads as one continuous journey. On: the departure airport
	 * can be changed when booking. */
	allowRelocate: boolean;
	/** Aircraft id from src/perf.ts, or "auto" for a typical type per route. */
	defaultAircraft: string;
	/** Weather id from src/perf.ts. */
	defaultWeather: string;
	/** ±fraction of the target time a destination may be off by. */
	tolerance: number;
	includeMedium: boolean;
	presets: number[];
	defaultMinutes: number;
	tags: string[];
	logPath: string;
	/** iOS / macOS Shortcuts to run on boarding and landing ("" = off). */
	boardShortcut: string;
	landShortcut: string;
	chime: boolean;
	keepAwake: boolean;
	statusBar: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
	homeAirport: "",
	allowRelocate: false,
	defaultAircraft: "auto",
	defaultWeather: "typical",
	tolerance: 0.15,
	includeMedium: true,
	presets: [15, 25, 45, 60, 90, 120],
	defaultMinutes: 45,
	tags: ["Deep work", "Writing", "Reading", "Study", "Planning", "Admin", "Creative"],
	logPath: "Brainstormer/Flight log.md",
	boardShortcut: "",
	landShortcut: "",
	chime: true,
	keepAwake: false,
	statusBar: true,
};

/** Merge stored settings over defaults, key by key. A missing or malformed key
 * falls back to its default; nothing the user set is ever reset (Sep 2). */
export function mergeSettings(stored: unknown): Settings {
	const out: Settings = { ...DEFAULT_SETTINGS, presets: [...DEFAULT_SETTINGS.presets], tags: [...DEFAULT_SETTINGS.tags] };
	if (!stored || typeof stored !== "object") return out;
	const s = stored as Record<string, unknown>;
	for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
		const v = s[key];
		const d = DEFAULT_SETTINGS[key];
		if (v === undefined || v === null) continue;
		if (Array.isArray(d)) {
			if (Array.isArray(v)) (out as unknown as Record<string, unknown>)[key] = v.filter((x) => typeof x === typeof d[0]);
		} else if (typeof v === typeof d) (out as unknown as Record<string, unknown>)[key] = v;
	}
	return out;
}

export class BrainstormerSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: BrainstormerPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		const save = () => this.plugin.saveSettings();
		containerEl.empty();
		startupSetting(containerEl, this.app, "brainstormer", "the flight deck");

		new Setting(containerEl).setName("Flights").setHeading();
		const home = findAirport(s.homeAirport);
		new Setting(containerEl)
			.setName("Home airport")
			.setDesc(
				(home ? `${home.iata} · ${home.city}, ${home.country}. ` : "Not set. ") +
					"Your first flight leaves from here. After that you depart from wherever you last landed.",
			)
			.addButton((b) =>
				b.setButtonText(home ? "Change" : "Choose").onClick(() =>
					new AirportSuggestModal(this.app, async (a) => {
						s.homeAirport = a.iata;
						await save();
						this.display();
					}).open(),
				),
			);
		new Setting(containerEl)
			.setName("Allow changing departure airport")
			.setDesc(
				"Off: each flight leaves from where the last one landed, so your flights form one unbroken journey. " +
					"On: you can pick a different departure airport when booking.",
			)
			.addToggle((t) => t.setValue(s.allowRelocate).onChange(async (v) => ((s.allowRelocate = v), await save())));
		new Setting(containerEl)
			.setName("Default aircraft")
			.setDesc("Automatic picks what an airline would typically fly on each route. You can change it per flight.")
			.addDropdown((d) => {
				d.addOption(AUTO, "Automatic (by route)");
				for (const a of AIRCRAFT) d.addOption(a.id, a.name);
				d.setValue(s.defaultAircraft).onChange(async (v) => ((s.defaultAircraft = v), await save()));
			});
		new Setting(containerEl)
			.setName("Default weather")
			.addDropdown((d) => {
				for (const w of WEATHER) d.addOption(w.id, w.name);
				d.setValue(s.defaultWeather).onChange(async (v) => ((s.defaultWeather = v), await save()));
			});
		new Setting(containerEl)
			.setName("Include regional airports")
			.setDesc("Adds medium-sized airports. More choice for short flights.")
			.addToggle((t) => t.setValue(s.includeMedium).onChange(async (v) => ((s.includeMedium = v), await save())));
		new Setting(containerEl)
			.setName("Duration presets (minutes)")
			.addText((t) =>
				t.setValue(s.presets.join(", ")).onChange(async (v) => {
					const list = v.split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n >= 1 && n <= 600);
					if (list.length) {
						s.presets = list;
						await save();
					}
				}),
			);
		new Setting(containerEl)
			.setName("Focus tags")
			.setDesc("Comma-separated. Used to sort your flights in the logbook.")
			.addTextArea((t) =>
				t.setValue(s.tags.join(", ")).onChange(async (v) => {
					s.tags = v.split(",").map((x) => x.trim()).filter(Boolean);
					await save();
				}),
			);

		new Setting(containerEl).setName("Storage").setHeading();
		new Setting(containerEl)
			.setName("Flight log file")
			.setDesc("A Markdown note in your vault, so it syncs. One flight event per line. Changing this does not move the old file.")
			.addText((t) =>
				t.setValue(s.logPath).onChange(async (v) => {
					const p = v.trim();
					if (p.toLowerCase().endsWith(".md") && !p.startsWith(".")) {
						s.logPath = p;
						await save();
						this.plugin.store.resetForNewPath();
						await this.plugin.store.load();
					}
				}),
			);

		new Setting(containerEl).setName("Shortcuts (iPhone, iPad, Mac)").setHeading();
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text:
				"Obsidian can't block apps or set a Focus mode, but a Shortcut can. Name a Shortcut here and it runs when you board " +
				"(it gets the flight's minutes as text input, so it can start a Clock timer and turn on a Focus) and when you land.",
		});
		new Setting(containerEl)
			.setName("On boarding, run Shortcut")
			.addText((t) => t.setPlaceholder("e.g. Board flight").setValue(s.boardShortcut).onChange(async (v) => ((s.boardShortcut = v.trim()), await save())));
		new Setting(containerEl)
			.setName("On landing, run Shortcut")
			.addText((t) => t.setPlaceholder("e.g. Land flight").setValue(s.landShortcut).onChange(async (v) => ((s.landShortcut = v.trim()), await save())));

		new Setting(containerEl).setName("Cabin").setHeading();
		new Setting(containerEl)
			.setName("Landing chime")
			.addToggle((t) => t.setValue(s.chime).onChange(async (v) => ((s.chime = v), await save())));
		new Setting(containerEl)
			.setName("Keep screen awake on the flight deck")
			.addToggle((t) => t.setValue(s.keepAwake).onChange(async (v) => ((s.keepAwake = v), await save())));
		new Setting(containerEl)
			.setName("Show countdown in the status bar")
			.setDesc("Desktop only.")
			.addToggle((t) =>
				t.setValue(s.statusBar).onChange(async (v) => {
					s.statusBar = v;
					await save();
					this.plugin.refreshStatusBar();
				}),
			);
	}
}
