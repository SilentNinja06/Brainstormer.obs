/* Minimal stand-in for the Obsidian API — enough to run the plugin in a browser
 * for screenshots. Not shipped. */
type Attrs = { cls?: string | string[]; text?: string; attr?: Record<string, string | number>; type?: string; value?: string };

function apply(el: HTMLElement, o?: Attrs | string) {
	if (!o) return el;
	if (typeof o === "string") { el.className = o; return el; }
	if (o.cls) el.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
	if (o.text !== undefined) el.textContent = o.text;
	if (o.type) el.setAttribute("type", o.type);
	if (o.value !== undefined) (el as HTMLInputElement).value = o.value;
	if (o.attr) for (const [k, v] of Object.entries(o.attr)) el.setAttribute(k, String(v));
	return el;
}
if (typeof HTMLElement !== "undefined") {
const P = HTMLElement.prototype as any;
P.createEl = function (tag: string, o?: Attrs) { const e = apply(document.createElement(tag), o); this.appendChild(e); return e; };
P.createDiv = function (o?: Attrs) { return this.createEl("div", o); };
P.createSpan = function (o?: Attrs) { return this.createEl("span", o); };
P.empty = function () { while (this.firstChild) this.removeChild(this.firstChild); };
P.setText = function (t: string) { this.textContent = t; };
P.addClass = function (...c: string[]) { this.classList.add(...c); };
P.removeClass = function (...c: string[]) { this.classList.remove(...c); };
P.toggleClass = function (c: string, v: boolean) { this.classList.toggle(c, v); };
P.setAttr = function (k: string, v: string) { this.setAttribute(k, v); };
P.onClickEvent = function (fn: any) { this.addEventListener("click", fn); };
P.hide = function () { this.style.display = "none"; };
P.show = function () { this.style.display = ""; };
(Element.prototype as any).empty = P.empty;
}

const ICONS: Record<string, string> = { pause: "❚❚", play: "▶", "notebook-pen": "✎", "corner-down-left": "↩", pencil: "✎", shuffle: "⤮", search: "⌕", "more-vertical": "⋮" };
export function setIcon(el: HTMLElement, name: string) { el.textContent = ICONS[name] ?? "•"; }
export function normalizePath(p: string) { return p.replace(/\/+/g, "/").replace(/^\/|\/$/g, ""); }
export const Platform = { isMobile: false, isIosApp: false, isMacOS: false };
export class Notice { constructor(msg: string) { console.log("[Notice]", msg); } }
export class TFile { constructor(public path: string) {} }
export class Menu { addItem() { return this; } showAtMouseEvent() {} showAtPosition() {} }

export class Modal {
	modalEl: HTMLElement; contentEl: HTMLElement;
	constructor(public app: any) {
		this.modalEl = document.createElement("div"); this.modalEl.className = "modal";
		this.contentEl = (this.modalEl as any).createDiv({ cls: "modal-content" });
	}
	open() { const host = document.getElementById("modal-host")!; host.empty(); host.appendChild(this.modalEl); (this as any).onOpen(); }
	close() { this.modalEl.remove(); (this as any).onClose?.(); }
}
export class SuggestModal<T> extends Modal { setPlaceholder() {} }
export class ItemView {
	contentEl: HTMLElement;
	constructor(public leaf: any) { this.contentEl = document.createElement("div"); this.contentEl.className = "view-content"; }
	registerInterval(id: number) { return id; }
	registerDomEvent() {}
}
export class PluginSettingTab { containerEl = document.createElement("div"); constructor(public app: any, public plugin: any) {} }
export class Setting { constructor(_: HTMLElement) {} setName() { return this; } setDesc() { return this; } setHeading() { return this; } addText() { return this; } addToggle() { return this; } addButton() { return this; } addTextArea() { return this; } addDropdown() { return this; } }
export class WorkspaceLeaf {}
export class Plugin {
	constructor(public app: any, public manifest: any) {}
	async loadData() { return null; } async saveData() {}
	registerView() {} addSettingTab() {} addRibbonIcon() {} addCommand() {} registerObsidianProtocolHandler() {}
	addStatusBarItem() { return document.createElement("div"); } registerEvent() {} registerInterval(i: number) { return i; }
}

/** In-memory vault with the subset of the API the store uses. */
export class MemVault {
	files = new Map<string, string>();
	getAbstractFileByPath(p: string) { return this.files.has(p) ? new TFile(p) : null; }
	failReads = false;
	async read(f: TFile) { if (this.failReads) throw new Error("read failed"); return this.files.get(f.path)!; }
	async process(f: TFile, fn: (d: string) => string) { if (this.failReads) throw new Error("read failed"); const n = fn(this.files.get(f.path)!); this.files.set(f.path, n); return n; }
	async create(p: string, d: string) { this.files.set(p, d); return new TFile(p); }
	async createFolder() {}
	on() { return {}; }
}
