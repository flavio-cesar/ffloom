import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = (...parts) => path.join(root, "dist", ...parts);

fs.rmSync(dist(), { recursive: true, force: true });
execFileSync(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc")], {
  cwd: root,
  stdio: "inherit",
});
fs.writeFileSync(dist("cjs", "package.json"), '{ "type": "commonjs" }\n');

// The ES module only re-exports the CommonJS build. One copy of the code means one set of
// binary paths and one FfmpegCommand class, no matter how each file of an app loads it.
const values = Object.keys(createRequire(import.meta.url)(dist("cjs", "index.js")));
const source = fs.readFileSync(path.join(root, "src", "index.ts"), "utf8");
const types = [...source.matchAll(/^ {2}export type (\w+)/gm)].map((m) => m[1]);
const typesOnly = types.filter((name) => !values.includes(name));

fs.mkdirSync(dist("esm"), { recursive: true });
fs.writeFileSync(dist("esm", "package.json"), '{ "type": "module" }\n');
fs.writeFileSync(
  dist("esm", "index.js"),
  `import ffloom from "../cjs/index.js";\nexport default ffloom;\n` +
    values.map((name) => `export const ${name} = ffloom.${name};\n`).join("")
);
fs.writeFileSync(
  dist("esm", "index.d.ts"),
  `import ffloom from "../cjs/index.js";\nexport default ffloom;\n` +
    values.map((name) => `export import ${name} = ffloom.${name};\n`).join("") +
    typesOnly.map((name) => `export type ${name} = ffloom.${name};\n`).join("")
);
console.log(`Built ffloom: ${values.length} values and ${typesOnly.length} types.`);
