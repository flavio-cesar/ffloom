import type { FilterSpec, FilterSpecObject } from "./types.js";

/** `out` and `[out]` both mean the link label `[out]`. */
export function linkLabel(name: string): string {
  return `[${name.replace(/^\[/, "").replace(/\]$/, "")}]`;
}

/**
 * Argument for `-map`. Link labels are wrapped in brackets, as fluent-ffmpeg does.
 * Stream specifiers ("0:v", "1:a:0?", "-0:s", "0") must reach FFmpeg untouched.
 */
export function mapArgument(spec: string): string {
  return /^-?\d+(:|\?|$)/.test(spec) ? spec : linkLabel(spec);
}

function optionValue(value: unknown): string {
  const text = String(value);
  if (typeof value !== "string" || /^'.*'$/s.test(text)) return text;
  // Same rule as fluent-ffmpeg: a comma would end the filter, so quote the value.
  // Everything else is passed as is, because callers already escape it by hand.
  if (text.includes(",")) return `'${text}'`;
  // Characters that would break the graph, quoted only when no escaping is present.
  if (/[;[\]]/.test(text) && !/['\\]/.test(text)) return `'${text}'`;
  return text;
}

function filterObjectToString(spec: FilterSpecObject): string {
  const labels = (list?: string | string[]) =>
    list ? (Array.isArray(list) ? list : [list]).map(linkLabel).join("") : "";

  let options = "";
  if (Array.isArray(spec.options)) {
    options = spec.options.map(optionValue).join(":");
  } else if (spec.options !== null && typeof spec.options === "object") {
    options = Object.entries(spec.options)
      .map(([key, value]) => `${key}=${optionValue(value)}`)
      .join(":");
  } else if (spec.options !== undefined && spec.options !== null) {
    // A plain string is already a complete option list ("640:480", "w=640:h=480").
    options = String(spec.options);
  }

  return `${labels(spec.inputs)}${spec.filter}${options ? `=${options}` : ""}${labels(spec.outputs)}`;
}

export function normalizeFilters(filters: FilterSpec | FilterSpec[]): string[] {
  return (Array.isArray(filters) ? filters : [filters]).map((item) =>
    typeof item === "string" ? item : filterObjectToString(item)
  );
}
