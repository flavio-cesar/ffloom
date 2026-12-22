import { FfloomError } from "./errors.js";
import type { FilterSpecObject } from "./types.js";

export interface SizeState {
  size?: string;
  aspect?: number;
  /** Padding color, or false when padding was turned off. */
  pad?: string | false;
}

const even = (n: number) => Math.round(n / 2) * 2;

export function parseAspect(aspect: string | number): number {
  const direct = Number(aspect);
  if (!Number.isNaN(direct)) return direct;
  const ratio = String(aspect).match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  if (ratio) return Number(ratio[1]) / Number(ratio[2]);
  throw new FfloomError(`Invalid aspect ratio: ${aspect}`, { code: "ERR_INVALID_ARG" });
}

function scaleAndPad(w: number, h: number, aspect: number, color: string): FilterSpecObject[] {
  return [
    {
      filter: "scale",
      options: {
        w: `if(gt(a,${aspect}),${w},trunc(${h}*a/2)*2)`,
        h: `if(lt(a,${aspect}),${h},trunc(${w}/a/2)*2)`,
      },
    },
    {
      filter: "pad",
      options: {
        w,
        h,
        x: `if(gt(a,${aspect}),0,(${w}-iw)/2)`,
        y: `if(lt(a,${aspect}),0,(${h}-ih)/2)`,
        color,
      },
    },
  ];
}

/** Turn .size(), .aspect() and .autopad() into the scale/pad filters fluent-ffmpeg produces. */
export function buildSizeFilters(state: SizeState): FilterSpecObject[] {
  if (state.size === undefined) return [];
  const size = String(state.size).trim();

  const percent = size.match(/^(\d+(?:\.\d+)?)%$/);
  if (percent) {
    const ratio = Number(percent[1]) / 100;
    return [
      { filter: "scale", options: { w: `trunc(iw*${ratio}/2)*2`, h: `trunc(ih*${ratio}/2)*2` } },
    ];
  }

  const parts = size.match(/^(\d+|\?)x(\d+|\?)$/i);
  if (!parts || (parts[1] === "?" && parts[2] === "?")) {
    throw new FfloomError(`Invalid size specified: ${state.size}`, { code: "ERR_INVALID_ARG" });
  }

  let width = parts[1] === "?" ? undefined : even(Number(parts[1]));
  let height = parts[2] === "?" ? undefined : even(Number(parts[2]));
  let aspect: number;

  if (width !== undefined && height !== undefined) {
    aspect = width / height;
  } else if (state.aspect !== undefined) {
    aspect = state.aspect;
    width ??= even(Math.round(Number(parts[2]) * aspect));
    height ??= even(Math.round(Number(parts[1]) / aspect));
  } else {
    // Keep the input aspect ratio. There is nothing to pad in this case.
    return [
      {
        filter: "scale",
        options:
          width !== undefined
            ? { w: width, h: "trunc(ow/a/2)*2" }
            : { w: "trunc(oh*a/2)*2", h: height! },
      },
    ];
  }

  return state.pad
    ? scaleAndPad(width!, height!, aspect, state.pad)
    : [{ filter: "scale", options: { w: width!, h: height! } }];
}
