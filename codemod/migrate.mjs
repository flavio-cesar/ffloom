import fs from "node:fs";
import path from "node:path";
import { tokenize } from "./lexer.mjs";

const OLD = "fluent-ffmpeg";
const NEW = "ffloom";
const CODE = /\.[cm]?[jt]sx?$/;
const OTHER = /\.(vue|svelte|astro|mdx?|html)$|^tsconfig.*\.json$/;
/** Never read. */
const NEVER = new Set(["node_modules", "bower_components", ".git"]);
/** Usually generated. Skipped, but listed, because a project may keep its own code there. */
const GENERATED = new Set(["dist", "build", "out", "coverage", "vendor"]);

/** Functions whose first argument is a module name. */
const LOADERS = new Set(["require", "import", "mock", "unmock", "doMock", "dontMock", "doUnmock", "setMock", "requireActual", "requireMock", "importActual", "importMock", "unstable_mockModule", "createRequire"]);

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

  /** Index of the bracket that opens the one closed at `i`. */
  const opening = (i, open, close) => {
    let depth = 0;
    for (; i >= 0; i -= 1) {
      if (tokens[i].type === "string") continue;
      if (tokens[i].value === ">" && tokens[i - 1]?.value === "=") continue; // () => type
      if (tokens[i].value === close) depth += 1;
      else if (tokens[i].value === open && (depth -= 1) === 0) return i;
    }
    return -1;
  };

  const isLoad = (i) => {
    const before = tokens[i - 1]?.value;
    if (before === "from" || before === "import") return true;
    if (before !== "(") return false;
    let name = i - 2;
    if (tokens[name]?.value === ">") name = opening(name, "<", ">") - 1; // vi.importActual<...>(
    if (tokens[name]?.value === ")") name = opening(name, "(", ")") - 1; // createRequire(...)(
    const called = tokens[name]?.value;
    const object = tokens[name - 1]?.value === "." ? tokens[name - 2]?.value : undefined;
    if (called === "resolve") return object === "require" || object === "meta";
    if (called === "module") return object === "mock";
    return LOADERS.has(called);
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

  // Inside a template, or where the scanner lost its way, the old name is not a token.
  for (const { index } of code.matchAll(new RegExp(`(["'\`])${OLD}\\1`, "g"))) {
    const seen = all.some((t) =>
      t.type === "comment" ? t.start < index && index < t.end : t.type === "string" && t.start === index
    );
    if (!seen) warn({ start: index }, `"${OLD}" is here inside other text and was left as it is. Check it by hand.`);
  }

  let out = code;
  for (const { start, end } of edits.reverse()) {
    out = out.slice(0, start + 1) + NEW + out.slice(end - 1);
  }
  warnings.sort((a, b) => a.line - b.line);
  return { code: out, changes: edits.length, warnings };
}

/** Swap the dependency, keeping the order, the indentation and the final newline. */
export function migratePackageJson(text, version) {
  const bom = text.startsWith("\ufeff") ? "\ufeff" : "";
  const pkg = JSON.parse(text.slice(bom.length));
  const warnings = [];
  let changes = 0;
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    if (!pkg[field]) continue;
    const range = pkg[field][OLD];
    if (typeof range === "string" && /^[a-z+]+:|\//i.test(range)) {
      warnings.push({ line: 1, message: `"${field}" installs ${OLD} from ${range}. It was left as it is: replace it with ffloom by hand.` });
      continue;
    }
    const entries = Object.entries(pkg[field]);
    const kept = entries
      .filter(([name]) => name !== `@types/${OLD}`)
      .filter(([name]) => !(name === OLD && NEW in pkg[field]))
      .map(([name, range]) => (name === OLD ? [NEW, `^${version}`] : [name, range]));
    if (JSON.stringify(kept) === JSON.stringify(entries)) continue;
    changes += 1;
    pkg[field] = Object.fromEntries(kept);
  }
  const handled = new Set(["dependencies", "devDependencies", "peerDependencies", "optionalDependencies", "name", "description", "keywords"]);
  for (const [field, value] of Object.entries(pkg)) {
    if (!handled.has(field) && JSON.stringify(value).includes(OLD)) {
      warnings.push({ line: 1, message: `"${field}" still mentions ${OLD}. Review it by hand.` });
    }
  }
  if (!changes) return { code: text, changes, warnings };
  const indent = text.match(/^[ \t]+(?=")/m)?.[0] ?? "  ";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  let code = bom + JSON.stringify(pkg, null, indent).replace(/\n/g, eol);
  if (/\n$/.test(text)) code += eol;
  return { code, changes, warnings };
}

function* walk(target, skipped) {
  if (fs.statSync(target).isFile()) {
    yield target;
    return;
  }
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) {
      if (NEVER.has(entry.name)) continue;
      if (GENERATED.has(entry.name) || entry.name.startsWith(".")) skipped.push(full);
      else yield* walk(full, skipped);
    } else if (entry.isFile()) {
      yield full;
    }
  }
}

/** Text of a UTF-8 file, or null: rewriting a file in another encoding would destroy its accents. */
function readText(file) {
  const bytes = fs.readFileSync(file);
  const text = bytes.toString("utf8");
  return Buffer.from(text).equals(bytes) ? text : null;
}

/** Migrate files and folders. Nothing is written unless `write` is true. */
export function migrate(targets, { version, write = false }) {
  const files = [];
  const skipped = [];
  for (const target of targets) {
    for (const file of walk(target, skipped)) {
      const name = path.basename(file);
      const isPackage = name === "package.json";
      if (!isPackage && !CODE.test(name) && !OTHER.test(name)) continue;
      let text = "";
      let result;
      try {
        text = readText(file);
        if (text === null) {
          const mentions = fs.readFileSync(file, "latin1").replaceAll("\0", "").includes(OLD);
          result = {
            changes: 0,
            warnings: mentions ? [{ line: 1, message: "Not a UTF-8 file, so it was not changed. Convert it to UTF-8 or change it by hand." }] : [],
          };
        } else if (isPackage) result = migratePackageJson(text, version);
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
      if (write && result.changes) {
        try {
          fs.writeFileSync(file, result.code);
        } catch (err) {
          result = { changes: 0, failed: true, warnings: [{ line: 1, message: `Could not write this file: ${err.message}` }, ...result.warnings] };
        }
      }
      files.push({ file, changes: result.changes, failed: Boolean(result.failed), warnings: result.warnings });
    }
  }
  return { files, skipped };
}
