import type { FilterSpec, FilterSpecObject } from "./types.js";

function formatOptionValue(val: string | number | boolean): string {
  const str = String(val);
  // Quote values containing FFmpeg filter separators or whitespace if not already quoted.
  if (/[ :,;[\]'\\]/.test(str) && !(str.startsWith("'") && str.endsWith("'"))) {
    return `'${str.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  }
  return str;
}

function formatFilterObject(spec: FilterSpecObject): string {
  let expr = spec.filter;

  if (spec.options !== undefined) {
    if (Array.isArray(spec.options)) {
      expr += `=${spec.options.map((v) => formatOptionValue(v)).join(":")}`;
    } else if (typeof spec.options === "object" && spec.options !== null) {
      const pairs = Object.entries(spec.options).map(
        ([k, v]) => `${k}=${formatOptionValue(v)}`
      );
      if (pairs.length > 0) {
        expr += `=${pairs.join(":")}`;
      }
    } else {
      expr += `=${formatOptionValue(spec.options)}`;
    }
  }

  const wrapLabel = (lbl: string) =>
    lbl.startsWith("[") && lbl.endsWith("]") ? lbl : `[${lbl}]`;

  const inputs = spec.inputs
    ? (Array.isArray(spec.inputs) ? spec.inputs : [spec.inputs]).map(wrapLabel).join("")
    : "";
  const outputs = spec.outputs
    ? (Array.isArray(spec.outputs) ? spec.outputs : [spec.outputs]).map(wrapLabel).join("")
    : "";

  return `${inputs}${expr}${outputs}`;
}

export function normalizeFilters(input: FilterSpec | FilterSpec[]): string[] {
  const list = Array.isArray(input) ? input : [input];
  return list.map((item) =>
    typeof item === "string" ? item : formatFilterObject(item)
  );
}
