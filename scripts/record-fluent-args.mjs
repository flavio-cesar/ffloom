// Records what fluent-ffmpeg generates for test/fixtures/chains.mjs.
// Usage: node scripts/record-fluent-args.mjs <folder with fluent-ffmpeg 2.1.3 installed>
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { chains } from "../test/fixtures/chains.mjs";

const fluent = createRequire(import.meta.url)(path.resolve(process.argv[2]));
const recorded = {};
for (const [name, chain] of Object.entries(chains)) {
  recorded[name] = chain(fluent)._getArguments().map(String);
}

const own = (o) => Object.keys(o).filter((k) => typeof o[k] === "function" && !/^_/.test(k)).sort();
const result = {
  source: "fluent-ffmpeg 2.1.3",
  methods: own(fluent.prototype),
  statics: own(fluent),
  arguments: recorded,
};
const file = new URL("../test/fixtures/fluent-args.json", import.meta.url);
fs.writeFileSync(file, JSON.stringify(result, null, 2) + "\n");
console.log(`${Object.keys(recorded).length} chains, ${result.methods.length} methods, ${result.statics.length} static`);
