import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

type Tool = "ffmpeg" | "ffprobe";

interface GlobalFfloomState {
  ffmpegPath: string | null;
  ffprobePath: string | null;
}

const STATE_SYMBOL = Symbol.for("ffloom.state.v1");

/** One set of paths per process, even when a bundler or npm ends up with two copies of ffloom. */
function getGlobalState(): GlobalFfloomState {
  const g = globalThis as Record<symbol, GlobalFfloomState | undefined>;
  return (g[STATE_SYMBOL] ??= { ffmpegPath: null, ffprobePath: null });
}

export function setFfmpegPath(binPath: string | null): void {
  getGlobalState().ffmpegPath = binPath || null;
}

export function setFfprobePath(binPath: string | null): void {
  getGlobalState().ffprobePath = binPath || null;
}

export function getConfiguredFfmpegPath(): string | null {
  return getGlobalState().ffmpegPath;
}

export function getConfiguredFfprobePath(): string | null {
  return getGlobalState().ffprobePath;
}

/** Look for @ffbins/<tool> next to ffloom, next to the running script and in the current folder. */
function fromFfbins(tool: Tool): string | null {
  const bases = [
    typeof __filename === "string" ? __filename : undefined,
    process.argv[1] ? path.resolve(process.argv[1]) : undefined,
    path.join(process.cwd(), "package.json"),
  ];
  for (const base of bases) {
    if (!base) continue;
    try {
      const mod = createRequire(base)(`@ffbins/${tool}`);
      const file = typeof mod === "string" ? mod : mod?.path;
      if (typeof file === "string" && fs.existsSync(file)) return file;
    } catch {
      // Not installed there.
    }
  }
  return null;
}

function resolveTool(tool: Tool, override?: string): string {
  const state = getGlobalState();
  const env = process.env[tool === "ffmpeg" ? "FFMPEG_PATH" : "FFPROBE_PATH"];
  const chosen =
    override ||
    (tool === "ffmpeg" ? state.ffmpegPath : state.ffprobePath) ||
    // Like fluent-ffmpeg, ignore the variable when it points nowhere.
    (env && fs.existsSync(env) ? env : null) ||
    fromFfbins(tool);
  return chosen || tool;
}

export function resolveFfmpegExecutable(override?: string): string {
  return resolveTool("ffmpeg", override);
}

export function resolveFfprobeExecutable(override?: string): string {
  return resolveTool("ffprobe", override);
}
