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

/**
 * Look for @ffbins/<tool> next to ffloom and next to the running script. Never in the current
 * folder: loading a package from there would run code from wherever the user happens to be.
 */
function fromFfbins(tool: Tool): string | null {
  const bases = [typeof __filename === "string" ? __filename : undefined, process.argv[1]];
  for (const base of bases) {
    if (!base) continue;
    try {
      const mod = createRequire(path.resolve(base))(`@ffbins/${tool}`);
      const file = typeof mod === "string" ? mod : mod?.path;
      if (typeof file === "string" && fs.existsSync(file)) return file;
    } catch {
      // Not installed there.
    }
  }
  return null;
}

/** Windows looks for programs in the current folder before the PATH. Look in the PATH first. */
function fromWindowsPath(tool: Tool): string | null {
  if (process.platform !== "win32") return null;
  const folders = (process.env.PATH ?? "").split(path.delimiter).filter((f) => path.isAbsolute(f));
  return folders.map((f) => path.join(f, `${tool}.exe`)).find((f) => fs.existsSync(f)) ?? null;
}

/** Like fluent-ffmpeg, ignore the variable when it points nowhere. */
function fromEnvironment(name: string): string | null {
  const file = process.env[name];
  return file && fs.existsSync(file) ? file : null;
}

export function resolveFfmpegExecutable(override?: string): string {
  return (
    override ||
    getGlobalState().ffmpegPath ||
    fromEnvironment("FFMPEG_PATH") ||
    fromFfbins("ffmpeg") ||
    fromWindowsPath("ffmpeg") ||
    "ffmpeg"
  );
}

/** `ffmpeg` is the path a command uses. An ffprobe in the same folder is a good match for it. */
export function resolveFfprobeExecutable(override?: string, ffmpeg?: string): string {
  const configured = ffmpeg || getGlobalState().ffmpegPath || fromEnvironment("FFMPEG_PATH");
  const folder = configured && path.dirname(configured);
  const names = [`ffprobe${path.extname(configured ?? "")}`, "ffprobe.exe"];
  const sibling =
    folder && folder !== "." && names.map((n) => path.join(folder, n)).find((f) => fs.existsSync(f));
  return (
    override ||
    getGlobalState().ffprobePath ||
    fromEnvironment("FFPROBE_PATH") ||
    sibling ||
    fromFfbins("ffprobe") ||
    fromWindowsPath("ffprobe") ||
    "ffprobe"
  );
}
