import { App, normalizePath, TFile } from "obsidian";
import { parseLog, planAppend, type LogRecord } from "./log";
import { reduceFlights, type Flight } from "./flights";

export type LogStatus = "absent" | "ok" | "unreadable";

/** Wait this long after startup before creating a log that isn't there yet,
 * so a second device doesn't race Sync with a fresh file. */
const CREATE_GRACE_MS = 15_000;

/**
 * Obsidian I/O for the flight log. All decisions about content live in the
 * pure `planAppend`; this class only reads, queues, and writes.
 *
 *  - Absent ≠ empty, unreadable ≠ empty: neither ever clears what's in memory,
 *    and a failed read never leads to a write.
 *  - New records go to a pending queue (persisted in plugin data) first, so a
 *    flight boarded while the log is unreadable or not yet synced isn't lost.
 *  - Every record seen on disk this session is "known"; if any vanish from disk
 *    they're appended again on the next write. Deleting a flight is a `void`
 *    record, never a line removal, so re-adding is always correct.
 */
export class FlightStore {
	status: LogStatus = "absent";
	badLines = 0;
	flights: Flight[] = [];
	lastError = "";

	private known = new Map<string, LogRecord>();
	private lastGood = "";
	private pending: LogRecord[];
	private chain: Promise<unknown> = Promise.resolve();
	private listeners = new Set<() => void>();
	private readonly startedAt = Date.now();
	private retryTimer: number | null = null;

	constructor(
		private app: App,
		private getPath: () => string,
		initialPending: LogRecord[],
		private persistPending: (p: LogRecord[]) => Promise<void>,
	) {
		this.pending = [...initialPending];
		this.recompute();
	}

	get path(): string {
		return normalizePath(this.getPath());
	}

	get pendingCount(): number {
		return this.pending.length;
	}

	onChange(fn: () => void): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	private emit(): void {
		for (const fn of this.listeners) {
			try {
				fn();
			} catch (e) {
				console.error("Brainstormer: listener failed", e);
			}
		}
	}

	private recompute(): void {
		const seen = new Set<string>();
		const all: LogRecord[] = [];
		for (const r of [...this.known.values(), ...this.pending]) {
			if (seen.has(r.id)) continue;
			seen.add(r.id);
			all.push(r);
		}
		this.flights = reduceFlights(all);
	}

	/** Serialize every read/write so appends never interleave. */
	private run<T>(fn: () => Promise<T>): Promise<T> {
		const next = this.chain.then(fn, fn);
		this.chain = next.catch(() => undefined);
		return next;
	}

	/** The log path changed: forget the old file's records so they aren't
	 * copied into the new one. Pending records follow the new path. */
	resetForNewPath(): void {
		this.known.clear();
		this.lastGood = "";
		this.badLines = 0;
		this.status = "absent";
		this.recompute();
	}

	load(): Promise<void> {
		return this.run(async () => {
			await this.read();
			this.recompute();
			this.emit();
			if (this.pending.length) await this.flushNow();
		});
	}

	private async read(): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(this.path);
		if (!file) {
			this.status = "absent";
			return;
		}
		if (!(file instanceof TFile)) {
			this.status = "unreadable";
			this.lastError = `${this.path} is a folder`;
			return;
		}
		let raw: string;
		try {
			raw = await this.app.vault.read(file);
		} catch (e) {
			this.status = "unreadable";
			this.lastError = String(e);
			console.error("Brainstormer: could not read flight log — leaving it untouched", e);
			return;
		}
		this.status = "ok";
		if (raw.trim() === "") return; // blank read: keep what we know, heal on next write
		const parsed = parseLog(raw);
		this.badLines = parsed.badLines;
		for (const r of parsed.records) if (!this.known.has(r.id)) this.known.set(r.id, r);
		this.lastGood = raw;
		// Anything pending that's now on disk is done.
		const before = this.pending.length;
		const onDisk = new Set(parsed.records.map((r) => r.id));
		this.pending = this.pending.filter((r) => !onDisk.has(r.id));
		if (this.pending.length !== before) await this.persistPending(this.pending);
	}

	/** Queue records and write them. Resolves true once they're on disk; false
	 * means they're safely queued and will be retried. */
	async append(...records: LogRecord[]): Promise<boolean> {
		this.pending.push(...records);
		await this.persistPending(this.pending);
		this.recompute();
		this.emit();
		return this.run(() => this.flushNow());
	}

	private scheduleRetry(ms: number): void {
		if (this.retryTimer !== null) return;
		this.retryTimer = window.setTimeout(() => {
			this.retryTimer = null;
			void this.load();
		}, ms);
	}

	dispose(): void {
		if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
		this.listeners.clear();
	}

	private async flushNow(): Promise<boolean> {
		if (!this.pending.length) return true;
		const path = this.path;
		const fresh = [...this.pending];
		const known = [...this.known.values()];
		let file = this.app.vault.getAbstractFileByPath(path);
		try {
			if (file && !(file instanceof TFile)) throw new Error(`${path} is a folder`);
			if (!file) {
				const age = Date.now() - this.startedAt;
				if (!this.lastGood && age < CREATE_GRACE_MS) {
					this.scheduleRetry(CREATE_GRACE_MS - age + 500);
					return false;
				}
				const plan = planAppend(null, fresh, known, this.lastGood);
				if (!plan.content) return true;
				await this.ensureFolder(path);
				file = await this.app.vault.create(path, plan.content);
				this.afterWrite(plan.content);
			} else {
				let written: string | null = null;
				await this.app.vault.process(file as TFile, (data) => {
					const plan = planAppend(data, fresh, known, this.lastGood);
					if (plan.healed) console.warn("Brainstormer: flight log read blank — restored the last good copy before appending.");
					written = plan.content;
					return plan.content ?? data;
				});
				if (written !== null) this.afterWrite(written);
				else this.afterWrite(null);
			}
			const done = new Set(fresh.map((r) => r.id));
			this.pending = this.pending.filter((r) => !done.has(r.id));
			await this.persistPending(this.pending);
			this.status = "ok";
			this.lastError = "";
			this.recompute();
			this.emit();
			return true;
		} catch (e) {
			this.lastError = String(e);
			console.error("Brainstormer: write failed — records kept in the queue and will be retried", e);
			this.scheduleRetry(30_000);
			this.emit();
			return false;
		}
	}

	private afterWrite(content: string | null): void {
		if (content === null) return;
		this.lastGood = content;
		const parsed = parseLog(content);
		this.badLines = parsed.badLines;
		for (const r of parsed.records) if (!this.known.has(r.id)) this.known.set(r.id, r);
	}

	private async ensureFolder(path: string): Promise<void> {
		const dir = path.split("/").slice(0, -1).join("/");
		if (!dir) return;
		let acc = "";
		for (const part of dir.split("/")) {
			acc = acc ? `${acc}/${part}` : part;
			if (!this.app.vault.getAbstractFileByPath(acc)) {
				try {
					await this.app.vault.createFolder(acc);
				} catch {
					/* created concurrently */
				}
			}
		}
	}
}
