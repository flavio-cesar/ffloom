import fs from "node:fs";
import { createRequire } from "node:module";

interface GlobalFfloomState {
  ffmpegPath: string | null;
  ffprobePath: string | null;
}

const STATE_SYMBOL = Symbol.for("ffloom.state.v1");

/**
 * Shared global state across ESM and CJS instances (ADR-10: avoids dual package hazard).
 */
function getGlobalState(): GlobalFfloomState {
  const g = globalThis as Record<symbol, GlobalFfloomState | undefined>;
  if (!g[STATE_SYMBOL]) {
    g[STATE_SYMBOL] = {
      ffmpegPath: null,
      ffprobePath: null,
    };
  }
  return g[STATE_SYMBOL]!;
}

export function setFfmpegPath(binPath: string | null): void {
  getGlobalState().ffmpegPath = binPath;
}

export function setFfprobePath(binPath: string | null): void {
  getGlobalState().ffprobePath = binPath;
}

export function getConfiguredFfmpegPath(): string | null {
  return getGlobalState().ffmpegPath;
}

export function getConfiguredFfprobePath(): string | null {
  return getGlobalState().ffprobePath;
}

function tryOptionalPackage(pkgName: string): string | null {
  try {
    const req = createRequire(
      typeof __filename === "string" ? __filename : process.cwd() + "/package.json"
    );
    const mod = req(pkgName);
    const candidate = typeof mod === "string" ? mod : mod?.path || mod?.default || null;
    if (typeof candidate === "string" && fs.existsSync(candidate)) {
      return candidate;
    }
  } catch {
    // Optional binary package not installed.
  }
  return null;
}

export function resolveFfmpegExecutable(override?: string): string {
  if (override) return override;
  const configured = getGlobalState().ffmpegPath;
  if (configured) return configured;
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  const fromFfbins = tryOptionalPackage("@ffbins/ffmpeg");
  if (fromFfbins) return fromFfbins;
  return "ffmpeg";
}

export function resolveFfprobeExecutable(override?: string): string {
  if (override) return override;
  const configured = getGlobalState().ffprobePath;
  if (configured) return configured;
  if (process.env.FFPROBE_PATH) return process.env.FFPROBE_PATH;
  const fromFfbins = tryOptionalPackage("@ffbins/ffprobe");
  if (fromFfbins) return fromFfbins;
  return "ffprobe";
}
