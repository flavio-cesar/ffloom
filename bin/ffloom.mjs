#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { migrate } from "../codemod/migrate.mjs";

const { version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const HELP = `ffloom ${version}

Usage: ffloom migrate [--write] [files or folders]

Moves a project from fluent-ffmpeg to ffloom: imports, require() calls, test mocks and
package.json. It lists what needs your attention. Without --write nothing is changed.
The default target is the current folder. node_modules and build folders are skipped.
`;

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith("-"));
const [command, ...targets] = args.filter((a) => !a.startsWith("-"));
const unknown = flags.find((f) => !["--write", "--help", "-h", "--version", "-v"].includes(f));

if (flags.includes("--version") || flags.includes("-v")) {
  console.log(version);
} else if (command !== "migrate" || unknown || flags.includes("--help") || flags.includes("-h")) {
  const wrong = unknown ?? (command && command !== "migrate" ? command : null);
  if (wrong) console.error(`Unknown option: ${wrong}\n`);
  console.log(HELP);
  process.exitCode = wrong || (!command && !flags.length) ? 1 : 0;
} else {
  const missing = targets.find((t) => !fs.existsSync(t));
  if (missing) {
    console.error(`Not found: ${missing}`);
    process.exit(1);
  }
  const write = flags.includes("--write");
  const files = migrate(targets.length ? targets : ["."], { version, write });
  const changed = files.filter((f) => f.changes);
  const warnings = files.flatMap((f) => f.warnings.map((w) => ({ ...w, file: f.file })));
  const show = (file) => path.relative(process.cwd(), file) || file;

  for (const { file } of changed) console.log(`${write ? "changed" : "would change"}  ${show(file)}`);
  if (warnings.length) console.log(`\nNeeds your attention (${warnings.length}):`);
  for (const w of warnings) console.log(`  ${show(w.file)}:${w.line}  ${w.message}`);

  if (!files.length) console.log("No use of fluent-ffmpeg found.");
  else if (changed.length && !write) console.log("\nNothing was written. Run again with --write to apply.");
  else if (changed.length) console.log("\nNow run your package manager's install and your tests.");
}
