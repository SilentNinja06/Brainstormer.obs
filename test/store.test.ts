import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemVault } from "../preview/obsidian-mock";
import { FlightStore } from "../src/store";
import { LOG_HEADER, parseLog, serializeRecord, type LogRecord } from "../src/log";

(globalThis as any).window ??= globalThis;
const PATH = "Brainstormer/Flight log.md";
const board = (id: string): LogRecord => ({ id, t: "board", f: id, at: "2026-11-01T10:00:00.000Z", from: "LHR", to: "CDG", km: 348, min: 30, seat: "1A" });

function setup(initial?: string, pending: LogRecord[] = []) {
	const vault = new MemVault();
	if (initial !== undefined) vault.files.set(PATH, initial);
	const saved: LogRecord[][] = [];
	const store = new FlightStore({ vault } as any, () => PATH, pending, async (p) => void saved.push([...p]));
	return { vault, store, saved };
}
const file = (...ids: string[]) => LOG_HEADER + "\n\n" + ids.map((i) => serializeRecord(board(i)) + "\n").join("");

beforeEach(() => vi.useRealTimers());

describe("FlightStore", () => {
	it("appends to an existing log without touching earlier lines", async () => {
		const start = file("a") + "garbage line kept as-is\n";
		const { vault, store } = setup(start);
		await store.load();
		expect(await store.append(board("b"))).toBe(true);
		const out = vault.files.get(PATH)!;
		expect(out.startsWith(start)).toBe(true);
		expect(store.flights.map((f) => f.id)).toEqual(["a", "b"]);
		expect(store.badLines).toBe(1);
	});

	it("does not create the log in the first seconds of a session (Sync may still deliver it)", async () => {
		vi.useFakeTimers();
		const { vault, store, saved } = setup();
		await store.load();
		expect(await store.append(board("a"))).toBe(false);
		expect(vault.files.has(PATH)).toBe(false);
		expect(saved.at(-1)!.map((r) => r.id)).toEqual(["a"]);
		expect(store.flights).toHaveLength(1); // still flying from the queue
	});

	it("creates the log later, with the real record and never empty", async () => {
		const { vault, store } = setup();
		(store as any).startedAt = Date.now() - 60_000;
		await store.load();
		expect(await store.append(board("a"))).toBe(true);
		expect(parseLog(vault.files.get(PATH)!).records.map((r) => r.id)).toEqual(["a"]);
	});

	it("never writes when the log can't be read, and keeps the record queued (Aug 6–7)", async () => {
		const { vault, store, saved } = setup(file("a"));
		vault.failReads = true;
		await store.load();
		expect(store.status).toBe("unreadable");
		expect(await store.append(board("b"))).toBe(false);
		expect(vault.files.get(PATH)).toBe(file("a"));
		expect(saved.at(-1)!.map((r) => r.id)).toEqual(["b"]);
		vault.failReads = false;
		await store.load();
		expect(parseLog(vault.files.get(PATH)!).records.map((r) => r.id)).toEqual(["a", "b"]);
		expect(store.pendingCount).toBe(0);
	});

	it("heals a log that turned blank instead of propagating 'everything cleared' (Aug 11–13)", async () => {
		const { vault, store } = setup(file("a", "b"));
		await store.load();
		vault.files.set(PATH, "");
		await store.load();
		expect(store.flights).toHaveLength(2);
		await store.append(board("c"));
		expect(parseLog(vault.files.get(PATH)!).records.map((r) => r.id)).toEqual(["a", "b", "c"]);
	});

	it("re-adds records that vanished from disk (Sync regression)", async () => {
		const { vault, store } = setup(file("a", "b"));
		await store.load();
		vault.files.set(PATH, file("a"));
		await store.append(board("c"));
		expect(parseLog(vault.files.get(PATH)!).records.map((r) => r.id).sort()).toEqual(["a", "b", "c"]);
	});

	it("flushes a queue left from a previous session on load", async () => {
		const { vault, store } = setup(file("a"), [board("q")]);
		await store.load();
		expect(parseLog(vault.files.get(PATH)!).records.map((r) => r.id)).toEqual(["a", "q"]);
	});
});
