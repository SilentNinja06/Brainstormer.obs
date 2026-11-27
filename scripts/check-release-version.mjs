#!/usr/bin/env node
/**
 * Release gate: the git tag must equal manifest.json's version, and
 * versions.json must list it. BRAT and Obsidian match releases by that exact
 * string, so a mismatch would publish a release nobody can install.
 *
 * Usage: node scripts/check-release-version.mjs <tag>
 */
import fs from "node:fs";

const tag = process.argv[2];
const manifest = JSON.parse(fs.readFileSync("manifest.json", "utf8"));
const versions = JSON.parse(fs.readFileSync("versions.json", "utf8"));
const problems = [];
if (!tag) problems.push("no tag given");
if (tag && tag.startsWith("v")) problems.push(`tag "${tag}" starts with "v"; use the bare version`);
if (tag && tag !== manifest.version) problems.push(`tag "${tag}" ≠ manifest.json version "${manifest.version}" (run: pnpm version:bump <version>)`);
if (!versions[manifest.version]) problems.push(`versions.json has no entry for ${manifest.version}`);
else if (versions[manifest.version] !== manifest.minAppVersion)
	problems.push(`versions.json[${manifest.version}] = ${versions[manifest.version]} ≠ minAppVersion ${manifest.minAppVersion}`);
if (problems.length) {
	for (const p of problems) console.error(`✗ ${p}`);
	process.exit(1);
}
console.log(`✓ release ${tag} matches manifest`);
