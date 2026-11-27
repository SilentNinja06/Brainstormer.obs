import { App, SuggestModal } from "obsidian";
import { allAirports, type Airport } from "../airports";
import { searchRoutes, type RouteOption } from "../routes";
import { hm } from "../format";

/** Search destinations by city, airport or code, listed by flight time from
 * where you are, shortest first. */
export class DestinationSuggestModal extends SuggestModal<RouteOption> {
	constructor(
		app: App,
		private from: Airport,
		private aircraft: string,
		private weather: string,
		private onPick: (o: RouteOption) => void,
	) {
		super(app);
		this.setPlaceholder(`Fly from ${from.city} to… (nearest first)`);
	}

	getSuggestions(query: string): RouteOption[] {
		const q = query.trim().toLowerCase();
		const match = q
			? (a: Airport) => a.iata.toLowerCase().startsWith(q) || a.city.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || a.country.toLowerCase() === q
			: (a: Airport) => a.large;
		return searchRoutes(this.from, allAirports(), match, this.aircraft, this.weather, 40);
	}

	renderSuggestion(o: RouteOption, el: HTMLElement): void {
		el.addClass("bs-suggest");
		el.createSpan({ cls: "bs-code", text: o.to.iata });
		const t = el.createDiv({ cls: "bs-suggest-text" });
		t.createDiv({ text: `${o.to.city}, ${o.to.country}` });
		t.createDiv({ cls: "bs-muted", text: `${hm(o.minutes)} · ${o.est.aircraft.name}` });
	}

	onChooseSuggestion(o: RouteOption): void {
		this.onPick(o);
	}
}
