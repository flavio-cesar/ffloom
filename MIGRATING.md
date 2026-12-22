# Migrating from fluent-ffmpeg

## 1. Run the migration tool

```bash
npx ffloom migrate
```

This only shows the plan. To apply it, commit your work and run:

```bash
npx ffloom migrate --write
npm install
```

You can pass files or folders: `npx ffloom migrate --write src test`.

What it changes:

| Before | After |
|---|---|
| `import ffmpeg from "fluent-ffmpeg"` | `import ffmpeg from "ffloom"` |
| `require("fluent-ffmpeg")`, `import("fluent-ffmpeg")` | `require("ffloom")`, `import("ffloom")` |
| `vi.mock("fluent-ffmpeg")`, `jest.mock(...)` | `vi.mock("ffloom")` |
| `"fluent-ffmpeg"` in `package.json` | `"ffloom"` |
| `"@types/fluent-ffmpeg"` in `package.json` | removed, the types are included |

It reads `.js`, `.cjs`, `.mjs`, `.jsx`, `.ts`, `.cts`, `.mts` and `.tsx`. Other files that mention `fluent-ffmpeg`, such as `.vue` and `.svelte`, are listed for you to change by hand. Comments and ordinary text stay as they are. Folders such as `dist`, `build` and the ones that start with a dot are skipped and listed.

## 2. Solve what it lists

| Not supported | What to do |
|---|---|
| `.flvmeta()`, `.updateFlvMetadata()`, `.setFlvtoolPath()` | Run `flvtool2` or `flvmeta` on the file after the `end` event. |
| `.preset("name")` and the `presets` option | Import the file and pass its function: `.preset(require("./presets/name").load)`. |
| `fluent-ffmpeg/lib/...` and members such as `_inputs` | They were private. Use `.getArgs()` to read the arguments. `_getArguments()` also works. |

The first two throw a `NotSupportedError` when they are called.

## 3. Run your tests

Nothing else should change. If something does, it may be one of these.

### Small differences

These commands failed or gave the wrong result in `fluent-ffmpeg`:

- `.outputOptions(["-metadata", "title=My Movie"])` keeps the title whole. It was cut at the space.
- `.outputOptions("-metadata title=A B C")` is split after the option name. It was passed as one invalid argument.
- `.videoBitrate("1.5M")` is accepted. It became `1.5Mk`.
- `.map("0:v")` selects a stream. It became the filter label `[0:v]`. Names such as `.map("out")` are still labels.
- `.clone()` works after `.output()`. It threw an error.

These work in a different way:

- `ffloom` does not check whether formats and codecs exist. If one does not, the message comes from FFmpeg, instead of `Video codec ... is not available`.
- `ffmpeg` receives `-c:v`, `-c:a`, `-vf` and `-af`, which mean the same as `-vcodec`, `-acodec`, `-filter:v` and `-filter:a`. This only matters to tests that compare the command line.
- `ffprobe` results include chapters. In `fluent-ffmpeg` that list was empty unless you passed `-show_chapters`.
- `progress` reports a missing number as `0`, not `NaN`, and `percent` never goes over 100.

## Trying it without changing code

npm can install `ffloom` under the old name:

```bash
npm install fluent-ffmpeg@npm:ffloom
```

Remove `@types/fluent-ffmpeg` in this case too.
