import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ffmpeg from "../dist/esm/index.js";
import { chains } from "./fixtures/chains.mjs";

const fluent = JSON.parse(fs.readFileSync(new URL("./fixtures/fluent-args.json", import.meta.url), "utf8"));

// Two spellings of the same FFmpeg options.
const SAME = {
  "-vcodec": "-c:v",
  "-acodec": "-c:a",
  "-vframes": "-frames:v",
  "-aq": "-q:a",
  "-filter:v": "-vf",
  "-filter:a": "-af",
};
const modern = (args) => args.map((a) => SAME[a] ?? a);

for (const [name, chain] of Object.entries(chains)) {
  test(`same arguments as fluent-ffmpeg: ${name}`, () => {
    assert.deepEqual(chain(ffmpeg).getArgs(), modern(fluent.arguments[name]));
  });
}

test("every public method and static function of fluent-ffmpeg exists", () => {
  const missing = fluent.methods.filter((m) => typeof ffmpeg.prototype[m] !== "function");
  const missingStatic = fluent.statics.filter((m) => typeof ffmpeg[m] !== "function");
  assert.deepEqual({ missing, missingStatic }, { missing: [], missingStatic: [] });
});
