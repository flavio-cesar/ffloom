import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers.mjs";

// Installs the packed tarball as a user would, with a stand-in for @ffbins.
const root = fileURLToPath(new URL("..", import.meta.url));
const dir = tempDir();
const app = path.join(dir, "app");
const run = (cwd, ...args) => {
  const env = { ...process.env, FFMPEG_PATH: "", FFPROBE_PATH: "" };
  const { stdout, stderr, status } = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
  assert.equal(status, 0, stderr + stdout);
  return stdout.trim();
};
let files;

function fakeFfbins(folder) {
  const pkg = path.join(folder, "@ffbins/ffmpeg");
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, "package.json"), '{"name":"@ffbins/ffmpeg","version":"9.1.0"}');
  fs.writeFileSync(path.join(pkg, "bin"), "");
  fs.writeFileSync(path.join(pkg, "index.js"), 'exports.path = require("path").join(__dirname, "bin");');
  return fs.realpathSync(path.join(pkg, "bin"));
}

test.before(() => {
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, "package.json"), '{"private":true}');
  // The build already ran, so skip "prepack" and pack what is being tested.
  const [packed] = JSON.parse(
    execSync(`npm pack --ignore-scripts --json --pack-destination "${dir}"`, { cwd: root, encoding: "utf8" })
  );
  files = packed.files.map((f) => f.path);
  execSync(`npm install "../${packed.filename}" --offline --no-audit --no-fund --loglevel error`, { cwd: app });
});

test("the package has what it needs and nothing else", async () => {
  const extra = files.filter((f) => !/^(dist|bin|codemod)\/|^(package\.json|README\.md|LICENSE|MIGRATING\.md)$/.test(f));
  assert.deepEqual(extra, []);
  assert.deepEqual(fs.readdirSync(path.join(app, "node_modules")).filter((n) => !n.startsWith(".")), ["ffloom"]);
});

test("import, require and the ffloom command work when installed", async () => {
  assert.equal(run(app, "--input-type=module", "-e", 'import f, { FfmpegCommand } from "ffloom"; console.log(f("a") instanceof FfmpegCommand)'), "true");
  assert.equal(run(app, "-e", 'const f = require("ffloom"); console.log(f("a") instanceof f)'), "true");
  assert.match(execSync("npx --no-install ffloom --version", { cwd: app, encoding: "utf8" }), /^\d+\.\d+\.\d+/);
});

test("works installed under the name fluent-ffmpeg (npm alias)", async () => {
  await fs.promises.cp(path.join(app, "node_modules/ffloom"), path.join(app, "node_modules/fluent-ffmpeg"), { recursive: true });
  assert.equal(run(app, "-e", 'console.log(typeof require("fluent-ffmpeg")("a").withSize)'), "function");
  assert.equal(run(app, "--input-type=module", "-e", 'import f from "fluent-ffmpeg"; console.log(typeof f.ffprobe)'), "function");
  fs.rmSync(path.join(app, "node_modules/fluent-ffmpeg"), { recursive: true });
});

test("finds @ffbins next to it, whatever the current folder", async () => {
  const show = 'console.log(f.resolveFfmpegExecutable())';
  fs.writeFileSync(path.join(app, "esm.mjs"), `import f from "ffloom"; ${show}`);
  fs.writeFileSync(path.join(app, "cjs.cjs"), `const f = require("ffloom"); ${show}`);
  assert.doesNotMatch(run(app, "cjs.cjs"), /@ffbins/);
  const bin = fakeFfbins(path.join(app, "node_modules"));
  for (const script of ["esm.mjs", "cjs.cjs"]) {
    assert.equal(run(app, script), bin);
    assert.equal(run(dir, path.join(app, script)), bin);
  }
});

test("finds @ffbins in a pnpm layout, where only the app can see it", async () => {
  const pnpm = path.join(dir, "pnpm");
  const store = path.join(pnpm, "node_modules/.pnpm/ffloom@0.2.0/node_modules/ffloom");
  await fs.promises.cp(path.join(app, "node_modules/ffloom"), store, { recursive: true });
  fs.symlinkSync(store, path.join(pnpm, "node_modules/ffloom"), "junction");
  fs.writeFileSync(path.join(pnpm, "app.mjs"), 'import f from "ffloom"; console.log(f.resolveFfmpegExecutable())');
  const bin = fakeFfbins(path.join(pnpm, "node_modules"));
  assert.equal(run(dir, path.join(pnpm, "app.mjs")), bin);
});

test("never loads @ffbins from the folder the user is in", () => {
  const cloned = path.join(dir, "cloned");
  const planted = path.join(cloned, "node_modules/@ffbins/ffmpeg");
  fs.mkdirSync(planted, { recursive: true });
  fs.writeFileSync(path.join(planted, "index.js"), 'console.log("planted code ran"); exports.path = __filename;');
  fs.rmSync(path.join(app, "node_modules/@ffbins"), { recursive: true });
  for (const script of ["esm.mjs", "cjs.cjs"]) {
    assert.doesNotMatch(run(cloned, path.join(app, script)), /planted/);
  }
});

test("types work with the older Node10 module resolution", async () => {
  fs.writeFileSync(
    path.join(app, "old.ts"),
    'import * as ffmpeg from "ffloom";\nconst c: ffmpeg.FfmpegCommand = ffmpeg("a").withSize("50%");\nexport default c;\n'
  );
  fs.symlinkSync(path.join(root, "node_modules/@types"), path.join(app, "node_modules/@types"), "junction");
  const tsc = path.join(root, "node_modules/typescript/bin/tsc");
  run(app, tsc, "--noEmit", "--strict", "--module", "commonjs", "--moduleResolution", "node10", "--types", "node", "--skipLibCheck", "false", "old.ts");
});
