import { App, SuggestModal } from "obsidian";
import { searchAirports, type Airport } from "../airports";

export class AirportSuggestModal extends SuggestModal<Airport> {
	constructor(app: App, private onPick: (a: Airport) => void, placeholder = "Search by city, airport, or code") {
		super(app);
		this.setPlaceholder(placeholder);
	}
	getSuggestions(query: string): Airport[] {
		return searchAirports(query, 40);
	}
	renderSuggestion(a: Airport, el: HTMLElement): void {
		el.addClass("bs-suggest");
		el.createSpan({ cls: "bs-code", text: a.iata });
		const t = el.createDiv({ cls: "bs-suggest-text" });
		t.createDiv({ text: `${a.city}, ${a.country}` });
		t.createDiv({ cls: "bs-muted", text: a.name });
	}
	onChooseSuggestion(a: Airport): void {
		this.onPick(a);
	}
}
