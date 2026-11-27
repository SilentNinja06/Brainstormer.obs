import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LOG_HEADER, parseLine, parseLog, planAppend, serializeRecord, type LogRecord } from "../src/log";

const golden = readFileSync(new URL("./fixtures/flight-log.md", import.meta.url), "utf8");
const rec = (id: string, extra: Partial<LogRecord> = {}): LogRecord => ({
	id, t: "note", f: "f_a", at: "2026-11-20T10:00:00.000Z", text: id, ...extra,
});

describe("parseLog (golden file)", () => {
	const p = parseLog(golden);
	it("reads every valid record once, in file order", () => {
		expect(p.records.map((r) => r.id)).toEqual(["f_a", "p_1", "r_1", "end:f_a", "n_1", "f_b", "end:f_b", "f_c", "x_1", "f_e", "end:f_e"]);
	});
	it("repairs smart quotes and list markers (Aug 11–13)", () => {
		expect(p.records.find((r) => r.id === "f_c")?.to).toBe("FRA");
	});
	it("collapses Sync-duplicated lines by id, first wins", () => {
		expect(p.duplicates).toBe(2);
		expect(p.records.find((r) => r.id === "end:f_b")?.t).toBe("divert");
	});
	it("counts unreadable lines instead of throwing (Aug 26 shred)", () => {
		expect(p.badLines).toBe(2);
	});
	it("reads the aircraft, weather and plan fields added in 0.3.0", () => {
		expect(p.records.find((r) => r.id === "f_e")).toMatchObject({ ac: "q400", wx: "typical", alt: 14000 });
	});
	it("keeps unknown record kinds and fields", () => {
		expect(p.records.find((r) => r.id === "x_1")).toMatchObject({ t: "future-kind", extra: true });
	});
});

describe("serializeRecord", () => {
	it("is always one line, even with newlines and U+2028 in text", () => {
		const line = serializeRecord(rec("n", { text: "a\nb\u2028c\u2029d" }));
		expect(line.split(/\r?\n|\u2028|\u2029/)).toHaveLength(1);
		expect(parseLine(line)?.text).toBe("a\nb\u2028c\u2029d");
	});
});

describe("planAppend data safety", () => {
	it("never creates a file with nothing in it (Aug 11–13)", () => {
		expect(planAppend(null, []).content).toBeNull();
		expect(planAppend("", []).content).toBeNull();
	});
	it("creates the file with a header and the first record", () => {
		const out = planAppend(null, [rec("a")]).content!;
		expect(out.startsWith(LOG_HEADER)).toBe(true);
		expect(parseLog(out).records.map((r) => r.id)).toEqual(["a"]);
	});
	it("keeps existing content byte-for-byte, including lines it can't read", () => {
		const out = planAppend(golden, [rec("new")]).content!;
		expect(out.startsWith(golden)).toBe(true);
		expect(out.slice(golden.length)).toBe(serializeRecord(rec("new")) + "\n");
	});
	it("adds a newline before appending to a file without one", () => {
		const out = planAppend(LOG_HEADER + "\n" + serializeRecord(rec("a")), [rec("b")]).content!;
		expect(parseLog(out).records.map((r) => r.id)).toEqual(["a", "b"]);
	});
	it("restores the last good copy when disk reads blank (Aug 6–7 / not-yet-synced)", () => {
		const plan = planAppend("", [rec("new")], [], golden);
		expect(plan.healed).toBe(true);
		expect(plan.content!.startsWith(golden)).toBe(true);
		expect(parseLog(plan.content!).records).toHaveLength(12);
	});
	it("re-adds known records that vanished from disk (union with disk)", () => {
		const disk = LOG_HEADER + "\n\n" + serializeRecord(rec("a")) + "\n";
		const plan = planAppend(disk, [rec("c")], [rec("a"), rec("b")]);
		expect(plan.wrote).toEqual(["b", "c"]);
		expect(parseLog(plan.content!).records.map((r) => r.id)).toEqual(["a", "b", "c"]);
	});
	it("is idempotent: appending a record already on disk writes nothing", () => {
		const disk = planAppend(null, [rec("a")]).content!;
		expect(planAppend(disk, [rec("a")]).content).toBeNull();
	});
	it("only ever grows the file", () => {
		let disk: string | null = null;
		for (const id of ["a", "b", "c", "b", "d"]) {
			const next: string | null = planAppend(disk, [rec(id)]).content;
			if (next === null) continue;
			if (disk) expect(next.startsWith(disk)).toBe(true);
			disk = next;
		}
		expect(parseLog(disk!).records.map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
	});
});
