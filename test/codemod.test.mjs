import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { migrateCode, migratePackageJson } from "../codemod/migrate.mjs";
import { ffprobeAsync } from "../dist/esm/index.js";
import { pattern, tempDir } from "./helpers.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const cli = (cwd, ...args) =>
  spawnSync(process.execPath, [path.join(root, "bin/ffloom.mjs"), ...args], { cwd, encoding: "utf8" });
const project = async (name) => {
  const dir = path.join(tempDir(), name);
  await fs.promises.cp(path.join(root, "test/fixtures/projects", name), dir, { recursive: true });
  return dir;
};
const read = (...parts) => fs.readFileSync(path.join(...parts), "utf8");

test("a dry run reports everything and writes nothing", async () => {
  const dir = await project("server");
  const before = read(dir, "src/legacy.js");
  const { stdout, status } = cli(dir, "migrate");
  assert.equal(status, 0);
  assert.match(stdout, /would change {2}package\.json/);
  assert.match(stdout, /Nothing was written/);
  assert.equal(read(dir, "src/legacy.js"), before);
});

test("converts imports, dynamic imports and mocks, and nothing else", async () => {
  const dir = await project("server");
  const { stdout } = cli(dir, "migrate", "--write");
  assert.match(read(dir, "src/thumbs.ts"), /import ffmpeg, \{ type FfprobeData \} from "ffloom";/);
  assert.match(read(dir, "src/thumbs.ts"), /\/\/ Moved here from the old fluent-ffmpeg helper\./);
  const legacy = read(dir, "src/legacy.js");
  assert.match(legacy, /^import ffmpeg from 'ffloom';/);
  assert.match(legacy, /import\('ffloom'\)/);
  assert.match(legacy, /const hint = 'fluent-ffmpeg'/);
  assert.match(read(dir, "test/thumbs.test.js"), /vi\.mock\("ffloom"/);

  const attention = stdout.slice(stdout.indexOf("Needs your attention"));
  const found = attention.match(/^ {2}\S+:\d+/gm).map((l) => l.trim().replace(/\\/g, "/"));
  assert.deepEqual(found.sort(), [
    "README.md:3", // file type that is not converted
    "src/legacy.js:16", // private member
    "src/legacy.js:2", // internal file
    "src/legacy.js:4", // plain text
    "src/legacy.js:8", // presets option
    "src/legacy.js:9", // preset by name
    "src/legacy.js:10", // flvmeta
    "src/thumbs.ts:1", // types reference
  ].sort());
});

test("package.json: swaps the dependency and keeps the file's style", async () => {
  const dir = await project("server");
  cli(dir, "migrate", "--write");
  const text = read(dir, "package.json");
  const pkg = JSON.parse(text);
  assert.deepEqual(Object.entries(pkg.dependencies), [["express", "^5.0.0"], ["ffloom", `^${version}`], ["zod", "^4.0.0"]]);
  assert.deepEqual(pkg.devDependencies, { typescript: "^5.0.0" });
  assert.match(text, /^ {4}"name"/m);

  const cliDir = await project("cli");
  cli(cliDir, "migrate", "--write");
  const crlf = read(cliDir, "package.json");
  assert.equal(crlf.replace(/\r\n/g, "").includes("\n"), false);
  assert.ok(crlf.endsWith("}"));
});

test("a second run finds no imports left to change", async () => {
  const dir = await project("cli");
  cli(dir, "migrate", "--write");
  assert.match(cli(dir, "migrate").stdout, /No use of fluent-ffmpeg found/);
});

test("the converted CommonJS project really works", async () => {
  const dir = await project("cli");
  cli(dir, "migrate", "--write");
  fs.mkdirSync(path.join(dir, "node_modules"));
  fs.symlinkSync(root, path.join(dir, "node_modules/ffloom"), "junction");
  await pattern(1).saveAsync(path.join(dir, "in.avi"));
  const { stdout, stderr } = spawnSync(process.execPath, ["convert.js", "in.avi", "out.avi"], { cwd: dir, encoding: "utf8" });
  assert.match(stdout, /^start ffmpeg\n(progress \d+\n)+done\n$/, stderr);
  assert.equal((await ffprobeAsync(path.join(dir, "out.avi"))).streams[0].width, 32);
});

test("code that is easy to misread", async () => {
  const cases = [
    ['const re = /"/; const f = require("fluent-ffmpeg"); // "', 1],
    ["const x = a / b; const f = require('fluent-ffmpeg') / 2;", 1],
    ["const t = `${require('fluent-ffmpeg')} ${`x`} }`; import('fluent-ffmpeg')", 2],
    ["// require('fluent-ffmpeg')\n/* from 'fluent-ffmpeg' */", 0],
    ["<p>Don't</p>;\nexport { x } from 'fluent-ffmpeg';", 1],
    ["import x = require('fluent-ffmpeg');", 1],
    ["import 'fluent-ffmpeg';", 1],
    ["require(`fluent-ffmpeg`)", 1],
    ["require('fluent-ffmpeg-extra'); require('x/fluent-ffmpeg')", 0],
  ];
  for (const [code, expected] of cases) {
    const result = migrateCode(code);
    assert.equal(result.changes, expected, code);
    if (expected) assert.equal(result.code, code.replaceAll(/(?<![-/])fluent-ffmpeg(?!-)/g, "ffloom"), code);
    else assert.equal(result.code, code);
  }
});

test("package.json already on ffloom, or without fluent-ffmpeg, stays as it is", async () => {
  const same = '{"dependencies":{"ffloom":"^0.2.0"}}';
  assert.deepEqual(migratePackageJson(same, version), { code: same, changes: 0, warnings: [] });
  const both = migratePackageJson('{"dependencies":{"fluent-ffmpeg":"1","ffloom":"^9.0.0"}}', version);
  assert.deepEqual(JSON.parse(both.code).dependencies, { ffloom: "^9.0.0" });
  const pinned = migratePackageJson('{"overrides":{"fluent-ffmpeg":{"async":"3"}}}', version);
  assert.equal(pinned.warnings.length, 1);
});

test("the command line explains wrong use", async () => {
  assert.equal(cli(root, "--version").stdout.trim(), version);
  assert.equal(cli(root).status, 1);
  assert.match(cli(root, "migrate", "--wirte").stderr, /Unknown option: --wirte/);
  assert.match(cli(root, "migrate", "nowhere").stderr, /Not found: nowhere/);
});
