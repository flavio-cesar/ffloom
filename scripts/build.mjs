import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const tscScript = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");

fs.rmSync(path.join(ROOT, "dist"), { recursive: true, force: true });

execFileSync(process.execPath, [tscScript, "-p", "tsconfig.json"], {
  cwd: ROOT,
  stdio: "inherit",
});

execFileSync(process.execPath, [tscScript, "-p", "tsconfig.cjs.json"], {
  cwd: ROOT,
  stdio: "inherit",
});

// Mark dist/cjs as CommonJS and provide fluent-ffmpeg compatible CJS entrypoint
fs.writeFileSync(
  path.join(ROOT, "dist", "cjs", "package.json"),
  JSON.stringify({ type: "commonjs" }, null, 2) + "\n",
  "utf8"
);

fs.writeFileSync(
  path.join(ROOT, "dist", "cjs", "index.cjs"),
  `"use strict";\nconst mod = require("./index.js");\nconst fn = mod.default;\nObject.assign(fn, mod);\nmodule.exports = fn;\n`,
  "utf8"
);

console.log("Built ffloom dual ESM + CJS + types in dist/");
