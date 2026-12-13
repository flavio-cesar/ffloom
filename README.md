<div align="center">

# ffloom

**The maintained, TypeScript-first drop-in replacement for `fluent-ffmpeg`.**

Zero runtime dependencies. Promise + `AbortSignal` support. Built for FFmpeg 7, 8, and 9.

[![Node >= 18](https://img.shields.io/badge/Node-%3E%3D18-0f172a?style=flat-square)](https://nodejs.org/)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-16a34a?style=flat-square)](#why-ffloom)
[![ESM + CJS](https://img.shields.io/badge/module-ESM_%2B_CJS-2563eb?style=flat-square)](#key-engineering-choices)
[![FFmpeg 7-9](https://img.shields.io/badge/FFmpeg-7_%7C_8_%7C_9-16a34a?style=flat-square)](#why-ffloom)
[![License: MIT](https://img.shields.io/badge/license-MIT-475569?style=flat-square)](#license)

[Why ffloom](#why-ffloom) · [Install](#install) · [Quick Start](#quick-start) · [Comparison](#how-it-compares) · [Migration](#migrating-from-fluent-ffmpeg) · [v0.1 Scope](#v01-api-coverage) · [FAQ](#faq)

</div>

---

## Why ffloom

`fluent-ffmpeg` was archived in May 2025, yet millions of weekly installs still run on it. If you maintain a Node.js app using `fluent-ffmpeg`, you are carrying three known problems:

```text
npm audit:   high severity vulnerability in async@0.2.9 (#1308)
FFmpeg 7+:   Error: Input format lavfi is not available (#1282)
ESM/Vite:    ReferenceError: __dirname is not defined (#1283)
```

`ffloom` keeps the fluent API you already know, written from scratch in strict TypeScript with **zero runtime dependencies**, **dual ESM + CommonJS exports**, and explicit async/await support via `.runAsync()` and `.saveAsync()`.

---

## Architecture at a glance

```mermaid
flowchart LR
  A["ffloom(input)"] --> B["Fluent builder<br/>(strict TS, 0 runtime deps)"]
  B --> C1[".save() / .run()<br/>returns `this` (EventEmitter)"]
  B --> C2[".saveAsync() / .runAsync()<br/>Promise + AbortSignal"]
  C1 --> D["Binary lookup<br/>(setFfmpegPath -> FFMPEG_PATH -> @ffbins/ffmpeg -> PATH)"]
  C2 --> D
  D --> E["FFmpeg 7 / 8 / 9<br/>(no blocking capability regex)"]
```

---

## Install

```bash
npm install ffloom
```

> [!TIP]
> **Need FFmpeg 9.1 binaries with zero `postinstall` scripts (`pnpm 10` ready)?** Install [`@ffbins/ffmpeg`](https://github.com/flavio-cesar/ffbins) and `@ffbins/ffprobe` alongside `ffloom`. `ffloom` detects them automatically with no manual `setFfmpegPath()` call.
> ```bash
> npm install ffloom @ffbins/ffmpeg @ffbins/ffprobe
> ```

---

## Quick Start

### Modern async/await with `AbortSignal`

```ts
import ffmpeg, { ffprobeAsync } from "ffloom";

const controller = new AbortController();

await ffmpeg("input.mp4")
  .videoCodec("libx264")
  .size("1280x?")
  .audioCodec("aac")
  .audioBitrate("192k")
  .on("progress", (p) => console.log(`${Math.round(p.percent ?? 0)}%`))
  .saveAsync("output.mp4", { signal: controller.signal });

const info = await ffprobeAsync("output.mp4");
console.log(info.format.duration); // number (e.g. 12.345), not string
```

### Drop-in `fluent-ffmpeg` EventEmitter style

`.run()` and `.save()` always return `this` (`FfmpegCommand`), never a Promise. Existing event chains keep working without breaking or throwing `UnhandledPromiseRejection`:

```js
import ffmpeg from "ffloom";

ffmpeg("input.mp4")
  .size("640x?")
  .on("end", () => console.log("Done"))
  .on("error", (err) => console.error(err))
  .save("output.mp4");
```

### Streaming fragmented MP4

```js
import { PassThrough } from "node:stream";
import ffmpeg from "ffloom";

const out = new PassThrough();

ffmpeg("input.mp4")
  .videoCodec("libx264")
  .format("mp4")
  .outputOptions(["-movflags", "frag_keyframe+empty_moov"])
  .pipe(out);
```

If you forget `-movflags frag_keyframe+empty_moov` when piping MP4, `ffloom` detects the FFmpeg error and attaches the exact fix hint to the error message.

---

## How it compares

| Library | Node.js | Runtime deps | Drop-in `fluent-ffmpeg` API | Promise + `AbortSignal` | FFmpeg 7-9 (`lavfi`) | Auto-detects `@ffbins` |
|---|---|---|---|---|---|---|
| **`ffloom`** | **>= 18** | **0** | **Yes (core 80/20)** | **Yes (`.runAsync`, `.saveAsync`)** | **Yes** | **Yes** |
| `fluent-ffmpeg` (archived) | >= 18 | 2 (`async` CVE, `which`) | Original | No | Broken (#1282) | No |
| `@modernized/fluent-ffmpeg` | >= 22 | 1 (`which`) | Yes | No | Partial | No |
| `node-av` | >= 20 | Native N-API | No (different API) | Yes | Yes | Bundled C libs |

### When NOT to use `ffloom`

- **If you want C-level performance without spawning a CLI process**, use [`node-av`](https://github.com/seydx/node-av).
- **If your app only runs one fixed FFmpeg command**, plain `child_process.spawn` is simpler and gives you full control.
- **Use `ffloom`** when you want a typed, zero-dependency fluent builder or need a low-friction upgrade path off `fluent-ffmpeg`.

---

## Migrating from `fluent-ffmpeg`

Swap the import (works in both ESM and CommonJS):

```diff
- import ffmpeg from "fluent-ffmpeg";
+ import ffmpeg from "ffloom";
```

Or CommonJS:

```diff
- const ffmpeg = require("fluent-ffmpeg");
+ const ffmpeg = require("ffloom");
```

**What stays the same:** `.input()`, `.output()`, `.videoCodec()`, `.audioCodec()`, `.size()`, `.autopad()`, `.fps()`, `.complexFilter()`, `.save()`, `.pipe()`, `.screenshots()`, `.ffprobe()`, `.setFfmpegPath()`, and events (`start`, `codecData`, `progress`, `stderr`, `end`, `error`).

**What improves automatically:**
- Zero `npm audit` alerts (`async@0.2.9` and `which` are gone).
- `lavfi` inputs and FFmpeg 7/8/9 flags work without regex failures.
- `ffprobe` uses `-print_format json` and still coerces numeric fields (`duration`, `size`, `bit_rate`, `sample_rate`) into JavaScript numbers while preserving `"N/A"`.
- Shared global state via `Symbol.for("ffloom.state.v1")`, so calling `setFfmpegPath()` in CJS is visible in ESM (no dual-package split).
- Windows processes spawn with `windowsHide: true` (no console flash in Electron) and clean up gracefully without leaving zombie FFmpeg processes.

---

## v0.1 API coverage

`ffloom v0.1` intentionally freezes the 20% of the API used in ~80% of real codebases so every supported method is tested against real FFmpeg binaries:

| Category | Supported in v0.1 |
|---|---|
| Setup & probing | `ffmpeg(input?, opts?)`, `setFfmpegPath`, `setFfprobePath`, `ffprobe`, `ffprobeAsync`, `clone`, `getArgs` |
| Input | `input` / `addInput`, `inputFormat`, `inputFPS`, `seekInput`, `loop`, `native`, `inputOptions` |
| Output | `output` / `addOutput`, `outputOptions`, `format` / `toFormat`, `seek`, `duration`, `map` |
| Video | `videoCodec`, `videoBitrate`, `fps`, `size`, `aspect`, `autopad`, `videoFilters`, `noVideo`, `frames` |
| Audio | `audioCodec`, `audioBitrate`, `audioChannels`, `audioFrequency`, `audioFilters`, `noAudio` |
| Filters & run | `complexFilter`, `preset(fn)`, `save` / `saveToFile`, `pipe` / `writeToStream`, `run`, `kill`, `screenshots` / `takeScreenshots`, `runAsync`, `saveAsync` |
| Events | `start`, `codecData`, `progress`, `stderr`, `end`, `error`, `filenames` |

> [!NOTE]
> Obsolete or non-portable methods (`flvmeta()`, `renice()`, string-based `preset("divx")`) and `mergeToFile()` (planned for v0.2) throw a clear `NotSupportedError` explaining the exact modern alternative.

---

## FAQ

<details>
<summary><strong>Why don't <code>.run()</code> and <code>.save()</code> return a Promise?</strong></summary>
<br />
In <code>fluent-ffmpeg</code>, calling <code>cmd.save(out).on("end", ...).on("error", ...)</code> relies on <code>.save()</code> returning <code>this</code>. Returning a Promise would break event chaining and trigger unhandled rejection crashes in Node 18+ whenever callers only attach <code>.on("error")</code>. Making <code>FfmpegCommand</code> a thenable would also break <code>async () =&gt; ffmpeg(input)</code>. Keeping <code>.run()</code>/<code>.save()</code> synchronous and providing <code>.runAsync()</code>/<code>.saveAsync()</code> gives both worlds cleanly.
</details>

<details>
<summary><strong>Why does <code>ffloom</code> skip capability checks before running FFmpeg?</strong></summary>
<br />
<code>fluent-ffmpeg</code> parsed <code>ffmpeg -formats</code> and <code>-codecs</code> with regexes before every command. Whenever FFmpeg changed its CLI table layout (as happened in FFmpeg 7 and 8), valid commands failed with false errors like <code>Input format lavfi is not available</code>. Skipping blocking regexes lets FFmpeg itself validate arguments directly, keeping <code>ffloom</code> compatible across FFmpeg 7, 8, 9, and future releases.
</details>

<details>
<summary><strong>Does <code>ffloom</code> require <code>@ffbins/ffmpeg</code>?</strong></summary>
<br />
No. <code>ffloom</code> is MIT-licensed and works with any FFmpeg binary: system <code>PATH</code>, <code>FFMPEG_PATH</code>, <code>ffmpeg.setFfmpegPath(...)</code>, <code>ffmpeg-static</code>, or <code>@ffbins/ffmpeg</code> (auto-detected if installed).
</details>

---

## License

MIT. See [LICENSE](./LICENSE).

FFmpeg is a trademark of Fabrice Bellard. `ffloom` is an independent project and is not affiliated with or endorsed by the FFmpeg project.
