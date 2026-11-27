#!/usr/bin/env node
/**
 * Mobile-safety + manifest check for a built plugin (Workstream D, §5).
 *
 * A real headless-Obsidian harness is impractical in CI, so this is the
 * documented fallback: lint the manifest, verify the built bundle has no
 * Node-only imports (that's what breaks a plugin on mobile), and check that
 * `isDesktopOnly` is honest.
 *
 * Usage: node check-mobile-safe.mjs <plugin-dir>
 * Exit 0 = pass, 1 = fail (with reasons on stderr).
 */
import fs from "node:fs";
import path from "node:path";
import { builtinModules } from "node:module";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: check-mobile-safe.mjs <plugin-dir>");
  process.exit(2);
}

const problems = [];
const fail = (msg) => problems.push(msg);

// ---- manifest lint --------------------------------------------------------
const manifestPath = path.join(dir, "manifest.json");
let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
} catch (e) {
  console.error(`FAIL: cannot read/parse ${manifestPath}: ${e.message}`);
  process.exit(1);
}

const REQUIRED = [
  "id",
  "name",
  "version",
  "minAppVersion",
  "description",
  "author",
  "isDesktopOnly",
];
for (const k of REQUIRED) {
  if (!(k in manifest)) fail(`manifest missing required key "${k}"`);
}
if ("isDesktopOnly" in manifest && typeof manifest.isDesktopOnly !== "boolean") {
  fail(`manifest.isDesktopOnly must be a boolean, got ${typeof manifest.isDesktopOnly}`);
}
if (manifest.version && !/^\d+\.\d+\.\d+/.test(String(manifest.version))) {
  fail(`manifest.version "${manifest.version}" is not semver`);
}

// ---- bundle: no Node built-ins unless isDesktopOnly -----------------------
const mainPath = path.join(dir, "main.js");
let bundle = "";
try {
  bundle = fs.readFileSync(mainPath, "utf8");
} catch (e) {
  fail(`cannot read built bundle ${mainPath} (did the build run?): ${e.message}`);
}

const nodeBuiltins = new Set(builtinModules);
const found = new Set();
const record = (mod) => {
  const bare = mod.replace(/^node:/, "").split("/")[0];
  if (mod.startsWith("node:") || nodeBuiltins.has(bare)) found.add(mod);
};
// esbuild keeps external imports as require("x") / import ... from "x".
for (const m of bundle.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)) record(m[1]);
for (const m of bundle.matchAll(/\bfrom\s*["']([^"']+)["']/g)) record(m[1]);
for (const m of bundle.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) record(m[1]);

if (found.size > 0 && manifest.isDesktopOnly !== true) {
  fail(
    `bundle imports Node built-ins [${[...found].sort().join(", ")}] but ` +
      `isDesktopOnly is not true — this breaks the plugin on mobile. Either ` +
      `remove the Node dependency or set isDesktopOnly: true (and mean it).`,
  );
}

// ---- report ---------------------------------------------------------------
if (problems.length > 0) {
  console.error(`✗ ${manifest.id ?? dir}: mobile-safety check failed`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
const nodeNote = found.size
  ? ` (desktop-only; Node built-ins: ${[...found].sort().join(", ")})`
  : " (no Node built-ins in bundle)";
console.log(`✓ ${manifest.id} v${manifest.version} — mobile-safety OK${nodeNote}`);
