import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const tsc = path.join(root, "node_modules/typescript/bin/tsc");
const modes = {
  "ES modules (node16)": ["--module", "node16", "test/types/usage.mts"],
  "CommonJS (node16)": ["--module", "node16", "test/types/usage.cts"],
  "bundler": ["--module", "esnext", "--moduleResolution", "bundler", "test/types/usage.mts"],
};

for (const [name, args] of Object.entries(modes)) {
  test(`types used like @types/fluent-ffmpeg compile: ${name}`, () => {
    const flags = ["--noEmit", "--strict", "--target", "es2022", "--types", "node", "--esModuleInterop"];
    const { stdout, status } = spawnSync(process.execPath, [tsc, ...flags, ...args], { cwd: root, encoding: "utf8" });
    assert.equal(status, 0, stdout);
  });
}
