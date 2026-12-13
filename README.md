# ffloom

A maintained, TypeScript-first drop-in replacement for `fluent-ffmpeg` with zero runtime dependencies, Promise + `AbortSignal` support, and native FFmpeg 7 to 9 compatibility.

`fluent-ffmpeg` was archived in May 2025. Projects that still depend on it face `npm audit` alerts from `async@0.2.9`, broken `lavfi` inputs on FFmpeg 7+ (#1282), and ESM/bundler crashes from dynamic `require` calls (#1283). `ffloom` keeps the fluent API you already know while fixing the underlying architecture.

## Why choose ffloom?

| Library | Node.js | Runtime deps | Drop-in `fluent-ffmpeg` API | Promise + `AbortSignal` | FFmpeg 7-9 (`lavfi`) | Optional prebuilt binaries |
|---|---|---|---|---|---|---|
| **`ffloom`** | **>= 18** | **0** | **Yes (core 80/20)** | **Yes (`.runAsync()`, `.saveAsync()`)** | **Yes** | **Auto-detects `@ffbins/ffmpeg`** |
| `fluent-ffmpeg` (archived) | >= 18 | 2 (`async` CVE, `which`) | Original | No | Broken (#1282) | Manual path |
| `@modernized/fluent-ffmpeg` | >= 22 | 1 (`which`) | Yes | No | Partial | Manual path |
| `node-av` | >= 20 | Native N-API | No (different API) | Yes | Yes | Bundled C libs |

If you are writing a brand new low-level media pipeline and want C-level bindings without spawning a CLI process, use `node-av`. If you only run a single fixed FFmpeg command, plain `child_process.spawn` is enough. Use `ffloom` when you want a typed, zero-dependency fluent builder or need a low-friction path off `fluent-ffmpeg`.

## Install

```bash
npm install ffloom
```

Need version-pinned FFmpeg 9.1 binaries with zero `postinstall` scripts (`pnpm 10` ready)? Install `@ffbins/ffmpeg` and `@ffbins/ffprobe` alongside `ffloom` and they are detected automatically:

```bash
npm install ffloom @ffbins/ffmpeg @ffbins/ffprobe
```

## Usage

### Modern async/await with `AbortSignal`

```ts
import ffmpeg, { ffprobeAsync } from "ffloom";

const controller = new AbortController();

await ffmpeg("input.mp4")
  .videoCodec("libx264")
  .size("1280x?")
  .audioCodec("aac")
  .saveAsync("output.mp4", { signal: controller.signal });

const info = await ffprobeAsync("output.mp4");
console.log(info.format.duration); // number, not string
```

### Legacy `fluent-ffmpeg` EventEmitter style (drop-in)

`.run()` and `.save()` always return the `FfmpegCommand` instance (`this`), never a Promise, so existing event chains keep working without unhandled rejection crashes:

```js
import ffmpeg from "ffloom";

ffmpeg("input.mp4")
  .size("640x?")
  .on("progress", (p) => console.log(`${Math.round(p.percent ?? 0)}%`))
  .on("end", () => console.log("Done"))
  .on("error", (err) => console.error(err))
  .save("output.mp4");
```

## Key engineering choices

- **No blocking capability regex checks:** `ffloom` does not parse `ffmpeg -formats` before every command, so FFmpeg 7, 8, and 9 (`lavfi`, new filters, new codecs) work without breaking.
- **Typed `ffprobe` JSON with legacy numeric fields:** uses `ffprobe -print_format json` and normalizes numeric fields like `format.duration`, `size`, and `sample_rate` into numbers while preserving `"N/A"`.
- **Safe across ESM and CommonJS:** global `setFfmpegPath()` / `setFfprobePath()` state is stored via `Symbol.for("ffloom.state.v1")` so mixed ESM/CJS projects never hit dual-package state splits.
- **Windows safe:** spawns with `windowsHide: true` (no console flash in Electron) and terminates cleanly without leaving zombie FFmpeg processes.
- **Explicit v0.1 scope:** obsolete Flash/dynamic-require methods (`flvmeta()`, `renice()`, string `preset("divx")`) throw a clear `NotSupportedError` with the modern alternative instead of failing obscurely.

## License

MIT. FFmpeg is a trademark of Fabrice Bellard.
