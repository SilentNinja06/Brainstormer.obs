#!/usr/bin/env node
/**
 * Set the plugin version everywhere it lives: package.json, manifest.json,
 * versions.json (version → minAppVersion). Pre-release versions are recorded too.
 *
 * Usage: pnpm version:bump 0.2.0
 * Then: commit, `git tag 0.2.0`, `git push origin 0.2.0`.
 */
import fs from "node:fs";

const v = process.argv[2];
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v ?? "")) {
	console.error("usage: version-bump.mjs <semver>, e.g. 0.2.0 or 0.2.0-beta.1");
	process.exit(2);
}
const rw = (f, fn) => {
	const raw = fs.readFileSync(f, "utf8");
	const tab = raw.includes("\n\t") ? "\t" : 2;
	fs.writeFileSync(f, JSON.stringify(fn(JSON.parse(raw)), null, tab) + "\n");
};
let minApp = "";
rw("manifest.json", (m) => ((minApp = m.minAppVersion), { ...m, version: v }));
rw("package.json", (p) => ({ ...p, version: v }));
rw("versions.json", (x) => ({ ...x, [v]: minApp }));
console.log(`version → ${v} (minAppVersion ${minApp})`);
