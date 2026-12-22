<div align="center">

# ffloom

**A drop-in replacement for `fluent-ffmpeg`, which is archived. Same API, zero dependencies.**

[![Node >= 18](https://img.shields.io/badge/Node-%3E%3D18-0f172a?style=flat-square)](https://nodejs.org/)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-16a34a?style=flat-square)](#what-changes)
[![ESM + CommonJS](https://img.shields.io/badge/module-ESM_%2B_CommonJS-2563eb?style=flat-square)](#install)
[![License: MIT](https://img.shields.io/badge/license-MIT-475569?style=flat-square)](#license)

[Install](#install) · [Migrate](#migrate-from-fluent-ffmpeg) · [Usage](#usage) · [What changes](#what-changes) · [Errors](#errors-and-stopping) · [FAQ](#faq)

</div>

`fluent-ffmpeg` served Node.js for more than ten years. It was archived in 2025 and still gets about 4 million downloads a week (December 2026), but FFmpeg moved on. With FFmpeg 8.1, a command that reads from `lavfi` fails before it starts ([#1282](https://github.com/fluent-ffmpeg/node-fluent-ffmpeg/issues/1282)).

```text
fluent-ffmpeg 2.1.3   Input format lavfi is not available
ffloom                works
```

`ffloom` has every public method of `fluent-ffmpeg` 2.1.3, with the same names and aliases. If your code only uses the public API, changing the import should be enough. This is a young project, so run your tests after the change.

## Install

```bash
npm install ffloom
```

You also need FFmpeg. `ffloom` uses the first one it finds:

1. the `ffmpegPath` option of the command
2. `ffmpeg.setFfmpegPath("/path/to/ffmpeg")`
3. the `FFMPEG_PATH` environment variable
4. the [`@ffbins/ffmpeg`](https://github.com/flavio-cesar/ffbins) package, if installed
5. `ffmpeg` in the system `PATH`

`ffprobe` works the same way, with `ffprobePath`, `setFfprobePath`, `FFPROBE_PATH` and `@ffbins/ffprobe`. If you only configure `ffmpeg`, an `ffprobe` in the same folder is used.

## Migrate from fluent-ffmpeg

```bash
npx ffloom migrate           # shows what would change
npx ffloom migrate --write   # changes imports, require(), test mocks and package.json
```

It also lists, with file and line, anything that needs a decision from you. See [MIGRATING.md](./MIGRATING.md).

## Usage

The API you know, with events:

```js
import ffmpeg from "ffloom"; // or: const ffmpeg = require("ffloom")

ffmpeg("input.mp4")
  .videoCodec("libx264")
  .size("1280x?")
  .on("progress", (p) => console.log(p.percent))
  .on("end", () => console.log("done"))
  .on("error", (err) => console.error(err.message))
  .save("output.mp4");
```

Or with promises and an `AbortSignal`:

```js
import ffmpeg, { ffprobeAsync } from "ffloom";

await ffmpeg("input.mp4")
  .audioCodec("aac")
  .saveAsync("output.mp4", { signal: AbortSignal.timeout(60_000) });

const { format } = await ffprobeAsync("output.mp4");
console.log(format.duration); // 12.345
```

MP4 to a stream has to be fragmented. If you forget, the error tells you what to add:

```js
ffmpeg("input.mp4")
  .format("mp4")
  .outputOptions("-movflags", "frag_keyframe+empty_moov")
  .pipe(response);
```

For everything else, the [fluent-ffmpeg documentation](https://github.com/fluent-ffmpeg/node-fluent-ffmpeg#readme) applies.

## What changes

| | `fluent-ffmpeg` 2.1.3 | `ffloom` |
|---|---|---|
| Dependencies | 2 | 0 |
| TypeScript types | separate package | included |
| Promises, `AbortSignal` | no | `runAsync()`, `saveAsync()`, `ffprobeAsync()` |
| Checks formats and codecs before running | yes, breaks with new FFmpeg releases | no, FFmpeg reports its own errors |
| `flvmeta()` and presets loaded by file name | yes | no, with an error that explains the alternative |
| Input stream destroyed halfway | waits forever | `error` event |

The arguments generated for 40 kinds of command are compared with the ones `fluent-ffmpeg` 2.1.3 generates, in every test run. The few intentional differences fix commands it would break, and are listed in [MIGRATING.md](./MIGRATING.md#small-differences).

Tested on Linux with FFmpeg 6.1, 8.1 and 9.1, and on Windows and macOS with the version their package managers install.

### When not to use it

- You run one fixed command: `child_process.spawn` is enough.
- You need frames in memory, without starting a process: look at [`node-av`](https://github.com/seydx/node-av).

## Errors and stopping

- A command ends with exactly one `end` or `error` event, after the process is gone.
- `.kill()` stops at once and can leave a truncated file. `.kill("SIGTERM")` lets FFmpeg close the file properly, on Windows too. The `killTimeout` option, in ms, forces it after a while. The default is no limit, and 30 seconds on Windows, where an FFmpeg that is stuck waiting for the network does not see the request. Both end in an `error` event that says `ffmpeg was killed with signal ...`, as in `fluent-ffmpeg`.
- An aborted `saveAsync()` rejects with `code: "ABORT_ERR"`. The incomplete file is not deleted.
- Other codes: `ERR_FFMPEG_EXIT`, `ERR_FFMPEG_SPAWN`, `ERR_FFMPEG_TIMEOUT`, `ERR_INPUT_STREAM`, `ERR_OUTPUT_STREAM`.

> [!WARNING]
> File names and options go straight to FFmpeg, without a shell. FFmpeg itself can still read URLs and other local files, so check what comes from your users before using it as an input or filter.

## FAQ

**Why do `.run()` and `.save()` not return a promise?**
Code written for `fluent-ffmpeg` chains `.on()` after `.save()`. A promise there would break it, and would also crash apps that only listen to `error`.

**Is it a fork?**
No, the code is new. The API and its behavior come from `fluent-ffmpeg`, and its authors are credited in the [license](./LICENSE).

**How do I escape a Windows path inside a filter?**
As with `fluent-ffmpeg`, you escape the colon twice, which takes four backslashes in a JavaScript string: `"C\\\\:/videos/subs.srt"`. Filter values are passed as you write them.

## License

MIT. FFmpeg is a trademark of Fabrice Bellard. `ffloom` is an independent project, not affiliated with FFmpeg or `fluent-ffmpeg`.
