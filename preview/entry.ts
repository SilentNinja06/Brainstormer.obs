import { MemVault } from "obsidian";
import BrainstormerPlugin from "../src/main";
import { mergeSettings } from "../src/settings";
import { FlightStore } from "../src/store";
import { serializeRecord, LOG_HEADER, type LogRecord } from "../src/log";
import { BookModal } from "../src/ui/bookModal";
import { BoardingPassModal, LandedModal } from "../src/ui/modals";
import { DeckView } from "../src/ui/deckView";
import { LogbookView } from "../src/ui/logbookView";
import { findAirport } from "../src/airports";
import { distanceKm } from "../src/geo";
import { estimate } from "../src/perf";

const now = Date.now();
const iso = (t: number) => new Date(t).toISOString();
const D = 86_400_000;
const recs: LogRecord[] = [];
const legs: [string, string, number, string, number][] = [
	["LHR", "CDG", 45, "Writing", 9], ["CDG", "AMS", 50, "Study", 8], ["AMS", "CPH", 75, "Deep work", 7],
	["CPH", "ARN", 60, "Reading", 6], ["ARN", "HEL", 45, "Planning", 5], ["HEL", "IST", 210, "Deep work", 4],
	["IST", "ATH", 90, "Writing", 3], ["ATH", "FCO", 120, "Creative", 2], ["FCO", "BCN", 90, "Study", 1],
];
const isBook = new URLSearchParams(location.search).get("view") === "book";
for (const [i, [a, b, min, tag, daysAgo]] of (isBook ? [] : legs).entries()) {
	const t = now - daysAgo * D;
	const id = `f_demo${i}`;
	recs.push({ id, t: "board", f: id, at: iso(t), from: a, to: b, km: Math.round(distanceKm(findAirport(a)!, findAirport(b)!)), min, seat: `${3 + i}C`, tag });
	recs.push({ id: `end:${id}`, t: i === 4 ? "divert" : "land", f: id, at: iso(t + (i === 4 ? 20 : min) * 60_000) });
}
if (!isBook) recs.push({ id: "n_demo", t: "note", f: "f_demo8", at: iso(now - D + 91 * 60_000), text: "Chapter outline finished. Placeholder note text." });
const active = new URLSearchParams(location.search).get("view") === "deck";
if (active) {
	const e = estimate(findAirport("BCN")!, findAirport("LIS")!, "auto", "typical")!;
	recs.push({ id: "f_live", t: "board", f: "f_live", at: iso(now - 31 * 60_000), from: "BCN", to: "LIS", km: Math.round(e.km), min: Math.round(e.blockMin), seat: "14A", tag: "Deep work", task: "Draft the project brief", ac: e.aircraft.id, wx: e.weather.id, alt: Math.round(e.cruiseFt), plan: e.plan });
}

const vault = new MemVault();
vault.files.set("Brainstormer/Flight log.md", LOG_HEADER + "\n\n" + recs.map((r) => serializeRecord(r) + "\n").join(""));
const app: any = { vault, workspace: {}, loadLocalStorage: () => "dev_preview", saveLocalStorage: () => {} };
const plugin: any = new (BrainstormerPlugin as any)(app, {});
plugin.settings = mergeSettings({ homeAirport: "BLI" });
plugin.store = new FlightStore(app, () => plugin.settings.logPath, [], async () => {});
plugin.openView = async () => {};

(async () => {
	await plugin.store.load();
	const view = new URLSearchParams(location.search).get("view") ?? "book";
	const root = document.getElementById("view-host")!;
	if (view === "book") new BookModal(app, plugin, { tag: "Writing" }).open();
	if (view === "pass") new BoardingPassModal(app, plugin.store.flights.at(-1), () => {}).open();
	if (view === "landed") new LandedModal(app, plugin, plugin.store.flights.at(-1)).open();
	if (view === "deck" || view === "deckidle" || view === "logbook") {
		const v: any = view === "logbook" ? new LogbookView({} as any, plugin) : new DeckView({} as any, plugin);
		root.appendChild(v.contentEl);
		await v.onOpen();
		(window as any).__tick = () => v.tick?.();
	}
	document.body.dataset.ready = "1";
})();
import { renderGlobe } from "../src/ui/globe";
if (new URLSearchParams(location.search).get("view") === "globes") {
	const host = document.getElementById("view-host")!;
	const pairs: [string, string, number][] = [["LHR", "JFK", 0.5], ["BCN", "LIS", 0.2], ["BCN", "FCO", 1], ["SYD", "LAX", 0.3]];
	for (const [a, b, t] of pairs) {
		const d = document.createElement("div");
		d.style.width = "180px"; d.style.display = "inline-block";
		host.appendChild(d);
		renderGlobe(d, { from: findAirport(a)!, to: findAirport(b)!, t, size: 180, overview: true });
	}
	document.body.dataset.ready = "1";
}
