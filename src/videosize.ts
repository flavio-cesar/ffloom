export interface SizeState {
  size?: string;
  aspect?: string | number;
  autopad?: boolean;
  padColor?: string;
}

function parseAspectRatio(aspect: string | number): string {
  if (typeof aspect === "number") {
    return String(aspect);
  }
  const s = aspect.trim();
  const ratioMatch = s.match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  if (ratioMatch) {
    return `(${ratioMatch[1]}/${ratioMatch[2]})`;
  }
  return s;
}

/**
 * Translate fluent-ffmpeg .size(), .aspect(), and .autopad() options into
 * deterministic FFmpeg scale/pad video filters.
 */
export function buildSizeFilters(state: SizeState): string[] {
  if (!state.size) return [];

  const s = state.size.trim();
  const filters: string[] = [];

  // Percentage scaling: "50%"
  const pctMatch = s.match(/^(\d+(?:\.\d+)?)%$/);
  if (pctMatch) {
    const factor = Number(pctMatch[1]) / 100;
    filters.push(`scale=trunc(iw*${factor}/2)*2:trunc(ih*${factor}/2)*2`);
    return filters;
  }

  // Fixed width, auto height: "640x?"
  const widthAutoMatch = s.match(/^(\d+)x\?$/i);
  if (widthAutoMatch) {
    const w = Number(widthAutoMatch[1]);
    if (state.aspect) {
      const ar = parseAspectRatio(state.aspect);
      filters.push(`scale=${w}:trunc(${w}/${ar}/2)*2`);
    } else {
      filters.push(`scale=${w}:-2`);
    }
    return filters;
  }

  // Auto width, fixed height: "?x720"
  const heightAutoMatch = s.match(/^\?x(\d+)$/i);
  if (heightAutoMatch) {
    const h = Number(heightAutoMatch[1]);
    if (state.aspect) {
      const ar = parseAspectRatio(state.aspect);
      filters.push(`scale=trunc(${h}*${ar}/2)*2:${h}`);
    } else {
      filters.push(`scale=-2:${h}`);
    }
    return filters;
  }

  // Exact dimensions: "1280x720"
  const exactMatch = s.match(/^(\d+)x(\d+)$/i);
  if (exactMatch) {
    const w = Number(exactMatch[1]);
    const h = Number(exactMatch[2]);
    if (state.autopad) {
      const color = state.padColor || "black";
      filters.push(
        `scale=w=${w}:h=${h}:force_original_aspect_ratio=decrease`,
        `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:${color}`
      );
    } else {
      filters.push(`scale=${w}:${h}`);
    }
    return filters;
  }

  throw new Error(
    `Invalid size specification "${state.size}". Expected "WxH", "Wx?", "?xH", or "N%".`
  );
}
