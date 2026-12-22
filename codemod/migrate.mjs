import fs from "node:fs";
import path from "node:path";
import { tokenize } from "./lexer.mjs";

const OLD = "fluent-ffmpeg";
const NEW = "ffloom";
const CODE = /\.[cm]?[jt]sx?$/;
const OTHER = /\.(vue|svelte|astro|mdx?|html)$|^tsconfig.*\.json$/;
const SKIP = new Set(["node_modules", "bower_components", "dist", "build", "out", "coverage", "vendor"]);

/** Functions whose first argument is a module name. */
const LOADERS = new Set(["require", "import", "resolve", "mock", "unmock", "doMock", "dontMock", "requireActual", "requireMock", "importActual", "importMock"]);

const FLV = "ffloom has no flvmeta support. Run flvtool2 or flvmeta on the file after the \"end\" event.";
const PRESET = "presets are not loaded by name. Import the file and pass its function: .preset(presetFile.load).";
/** Members that exist in fluent-ffmpeg and not in ffloom. */
const REMOVED = { flvmeta: FLV, updateFlvMetadata: FLV, setFlvtoolPath: FLV };
const PRIVATE = new Set(["_inputs", "_outputs", "_currentInput", "_currentOutput", "_global", "_complexFilters", "_spawnFfmpeg", "_prepare", "_checkCapabilities", "_getFfmpegPath", "_getFfprobePath", "_getFlvtoolPath", "_forgetPaths", "_ffprobeData"]);

/** Rewrite one source file. Returns the new code, how many names changed and the warnings. */
export function migrateCode(code) {
  if (!code.includes(OLD) && !Object.keys(REMOVED).some((name) => code.includes(name))) {
    return { code, changes: 0, warnings: [] };
  }
  const all = [...tokenize(code)];
  const tokens = all.filter((t) => t.type !== "comment");
  const warnings = [];
  const edits = [];
  const warn = (token, message) =>
    warnings.push({ line: code.slice(0, token.start).split("\n").length, message });

  const isLoad = (i) => {
    const before = tokens[i - 1]?.value;
    if (before === "from" || before === "import") return true;
    return before === "(" && LOADERS.has(tokens[i - 2]?.value);
  };

  tokens.forEach((token, i) => {
    if (token.type !== "string") return;
    if (token.value === OLD) {
      if (isLoad(i)) edits.push(token);
      else if (tokens[i - 1]?.value === "module") warn(token, `declare module "${OLD}" is not needed: ffloom ships its own types. Remove it.`);
      else warn(token, `"${OLD}" is used as text here and was left as it is.`);
    } else if (token.value.startsWith(`${OLD}/`)) {
      warn(token, `"${token.value}" is an internal file of ${OLD}. ffloom has no equivalent.`);
    }
  });

  for (const comment of all.filter((t) => t.type === "comment")) {
    if (new RegExp(`<reference\\s+types=["']${OLD}["']`).test(comment.value)) {
      warn(comment, "Remove this reference: ffloom ships its own types.");
    }
  }

  const usesLibrary = edits.length > 0;
  tokens.forEach((token, i) => {
    if (token.type !== "word") return;
    const member = tokens[i - 1]?.value === ".";
    const next = tokens[i + 1]?.value;
    const argument = tokens[i + 2];
    if (member && Object.hasOwn(REMOVED, token.value)) warn(token, `.${token.value}(): ${REMOVED[token.value]}`);
    if (!usesLibrary) return;
    if (member && PRIVATE.has(token.value)) warn(token, `${token.value} is private in ${OLD} and does not exist in ffloom.`);
    if (member && /^(preset|usingPreset)$/.test(token.value) && next === "(" && argument?.type === "string") {
      warn(token, `.${token.value}("${argument.value}"): ${PRESET}`);
    }
    if (!member && token.value === "presets" && next === ":") warn(token, `"presets" option: ${PRESET}`);
  });

  let out = code;
  for (const { start, end } of edits.reverse()) {
    out = out.slice(0, start + 1) + NEW + out.slice(end - 1);
  }
  warnings.sort((a, b) => a.line - b.line);
  return { code: out, changes: edits.length, warnings };
}

/** Swap the dependency, keeping the order, the indentation and the final newline. */
export function migratePackageJson(text, version) {
  const pkg = JSON.parse(text);
  const warnings = [];
  let changes = 0;
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    if (!pkg[field]) continue;
    const entries = Object.entries(pkg[field]);
    const kept = entries
      .filter(([name]) => name !== `@types/${OLD}`)
      .filter(([name]) => !(name === OLD && NEW in pkg[field]))
      .map(([name, range]) => (name === OLD ? [NEW, `^${version}`] : [name, range]));
    if (JSON.stringify(kept) === JSON.stringify(entries)) continue;
    changes += 1;
    pkg[field] = Object.fromEntries(kept);
  }
  for (const field of ["overrides", "resolutions", "pnpm"]) {
    if (JSON.stringify(pkg[field] ?? null).includes(OLD)) {
      warnings.push({ line: 1, message: `"${field}" still mentions ${OLD}. Review it by hand.` });
    }
  }
  if (!changes) return { code: text, changes, warnings };
  const indent = text.match(/^[ \t]+(?=")/m)?.[0] ?? "  ";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  let code = JSON.stringify(pkg, null, indent).replace(/\n/g, eol);
  if (/\n$/.test(text)) code += eol;
  return { code, changes, warnings };
}

function* walk(target) {
  if (fs.statSync(target).isFile()) {
    yield target;
    return;
  }
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name) && !entry.name.startsWith(".")) yield* walk(full);
    } else if (entry.isFile()) {
      yield full;
    }
  }
}

/** Migrate files and folders. Nothing is written unless `write` is true. */
export function migrate(targets, { version, write = false }) {
  const files = [];
  for (const target of targets) {
    for (const file of walk(target)) {
      const name = path.basename(file);
      const isPackage = name === "package.json";
      if (!isPackage && !CODE.test(name) && !OTHER.test(name)) continue;
      const text = fs.readFileSync(file, "utf8");
      let result;
      try {
        if (isPackage) result = migratePackageJson(text, version);
        else if (CODE.test(name)) result = migrateCode(text);
        else {
          const at = text.indexOf(OLD);
          result = {
            code: text,
            changes: 0,
            warnings: at < 0 ? [] : [{ line: text.slice(0, at).split("\n").length, message: `Mentions ${OLD}. This file type is not converted, change it by hand.` }],
          };
        }
      } catch (err) {
        result = { code: text, changes: 0, warnings: [{ line: 1, message: `Could not read this file: ${err.message}` }] };
      }
      if (!result.changes && !result.warnings.length) continue;
      if (write && result.changes) fs.writeFileSync(file, result.code);
      files.push({ file, changes: result.changes, warnings: result.warnings });
    }
  }
  return files;
}
