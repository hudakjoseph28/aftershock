#!/usr/bin/env node
// Builds the downloadable Chrome extension zip at public/downloads/aftershock-extension.zip.
// The zip contains the extension files at its root, so after unzipping, the folder itself is what you "Load unpacked".
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const src = join(root, "extension");
const outDir = join(root, "public", "downloads");
const out = join(outDir, "aftershock-extension.zip");

const manifest = JSON.parse(readFileSync(join(src, "manifest.json"), "utf8"));
if (manifest.manifest_version !== 3) throw new Error("extension/manifest.json must be Manifest V3");

// Every file the manifest references must exist.
const referenced = new Set();
for (const cs of manifest.content_scripts ?? []) for (const f of [...(cs.js ?? []), ...(cs.css ?? [])]) referenced.add(f);
for (const war of manifest.web_accessible_resources ?? []) for (const f of war.resources ?? []) referenced.add(f);
if (manifest.background?.service_worker) referenced.add(manifest.background.service_worker);
if (manifest.action?.default_popup) referenced.add(manifest.action.default_popup);
for (const f of referenced) statSync(join(src, f));

const files = readdirSync(src)
  .filter((f) => /\.(js|css|html|json|png)$/.test(f) && !f.startsWith("."))
  .sort();

mkdirSync(outDir, { recursive: true });
rmSync(out, { force: true });
execFileSync("zip", ["-X", "-q", out, ...files], { cwd: src });
console.log(`build:extension wrote public/downloads/aftershock-extension.zip (${files.length} files: ${files.join(", ")})`);
