import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import ffloom, {
  FfmpegCommand,
  NotSupportedError,
  normalizeFfprobeJson,
  parseProgressLine,
  timemarkToSeconds,
  setFfmpegPath,
  getConfiguredFfmpegPath,
} from "../dist/esm/index.js";

const require = createRequire(import.meta.url);
const ffloomCjs = require("../dist/cjs/index.cjs");

test("ADR-05: FfmpegCommand is never thenable and factory works in ESM and CJS", () => {
  const cmd = ffloom("input.mp4");
  assert.ok(cmd instanceof FfmpegCommand);
  assert.equal("then" in cmd, false);
  assert.equal(typeof cmd.run, "function");
  assert.equal(typeof cmd.runAsync, "function");
  assert.equal(typeof cmd.saveAsync, "function");

  const cjsCmd = ffloomCjs("input.mp4");
  assert.equal(typeof cjsCmd.getArgs, "function");
  assert.equal("then" in cjsCmd, false);
});

test("ADR-10: ESM and CJS share global path state via Symbol.for (no dual package hazard)", () => {
  try {
    setFfmpegPath("/custom/esm/ffmpeg");
    assert.equal(ffloomCjs.getConfiguredFfmpegPath(), "/custom/esm/ffmpeg");

    ffloomCjs.setFfmpegPath("/custom/cjs/ffmpeg");
    assert.equal(getConfiguredFfmpegPath(), "/custom/cjs/ffmpeg");
  } finally {
    setFfmpegPath(null);
  }
});

test("getArgs builds deterministic CLI flags for core 80/20 methods", () => {
  const args = ffloom("in.mp4")
    .inputFormat("mp4")
    .seekInput(2)
    .videoCodec("libx264")
    .videoBitrate(2500)
    .fps(30)
    .size("1280x720")
    .autopad("black")
    .videoFilters("eq=brightness=0.05")
    .audioCodec("aac")
    .audioBitrate("192k")
    .audioChannels(2)
    .audioFrequency(48000)
    .duration(10)
    .outputOptions(["-movflags", "+faststart"])
    .output("out.mp4")
    .getArgs();

  assert.deepEqual(args, [
    "-f", "mp4",
    "-ss", "2",
    "-i", "in.mp4",
    "-vf", "scale=w=1280:h=720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,eq=brightness=0.05",
    "-c:v", "libx264",
    "-b:v", "2500k",
    "-r", "30",
    "-c:a", "aac",
    "-b:a", "192k",
    "-ac", "2",
    "-ar", "48000",
    "-t", "10",
    "-movflags", "+faststart",
    "-y", "out.mp4",
  ]);
});

test("complexFilter supports object and string specs with output mapping", () => {
  const args = ffloom("a.mp4")
    .addInput("b.mp4")
    .complexFilter(
      [
        { filter: "scale", options: { w: 640, h: -2 }, inputs: "0:v", outputs: "v0" },
        { filter: "overlay", options: { x: 10, y: 20 }, inputs: ["v0", "1:v"], outputs: "outv" },
      ],
      "outv"
    )
    .output("merged.mp4")
    .getArgs();

  assert.ok(args.includes("-filter_complex"));
  const idx = args.indexOf("-filter_complex");
  assert.equal(args[idx + 1], "[0:v]scale=w=640:h=-2[v0];[v0][1:v]overlay=x=10:y=20[outv]");
  assert.equal(args[idx + 2], "-map");
  assert.equal(args[idx + 3], "[outv]");
});

test("ADR-07: normalizeFfprobeJson coerces numeric strings while preserving N/A", () => {
  const normalized = normalizeFfprobeJson({
    format: {
      filename: "clip.mp4",
      nb_streams: 2,
      duration: "12.345000",
      size: "1048576",
      bit_rate: "N/A",
    },
    streams: [
      {
        index: 0,
        codec_type: "video",
        codec_name: "h264",
        width: 1920,
        height: 1080,
        duration: "12.345",
        bit_rate: "2500000",
        nb_frames: "370",
      },
      {
        index: 1,
        codec_type: "audio",
        sample_rate: "48000",
        channels: 2,
      },
    ],
    chapters: [{ id: 0, start_time: "0.000", end_time: "5.000" }],
  });

  assert.equal(normalized.format.duration, 12.345);
  assert.equal(normalized.format.size, 1048576);
  assert.equal(normalized.format.bit_rate, "N/A");
  assert.equal(normalized.streams[0].bit_rate, 2500000);
  assert.equal(normalized.streams[0].nb_frames, 370);
  assert.equal(normalized.streams[1].sample_rate, 48000);
  assert.equal(normalized.chapters[0].end_time, 5);
});

test("ADR-08: parseProgressLine handles modern KiB, N/A bitrate, and calculates percent", () => {
  assert.equal(timemarkToSeconds("00:01:30.50"), 90.5);
  assert.equal(timemarkToSeconds("N/A"), null);

  const prog = parseProgressLine(
    "frame=  150 fps= 60.0 q=28.0 size=     256KiB time=00:00:05.00 bitrate=N/A speed=2.0x",
    10
  );
  assert.ok(prog);
  assert.equal(prog.frames, 150);
  assert.equal(prog.currentFps, 60);
  assert.equal(prog.targetSize, 256);
  assert.equal(prog.currentKbps, 0);
  assert.equal(prog.timemark, "00:00:05.00");
  assert.equal(prog.percent, 50);
});

test("v0.1 frozen matrix throws NotSupportedError for legacy/out-of-scope methods", () => {
  const cmd = ffloom("in.mp4");
  assert.throws(() => cmd.flvmeta(), NotSupportedError);
  assert.throws(() => cmd.renice(), NotSupportedError);
  assert.throws(() => cmd.preset("divx"), NotSupportedError);
  assert.throws(() => cmd.mergeToFile(), NotSupportedError);

  // Function presets remain supported
  cmd.preset((c) => c.videoCodec("libx264"));
  assert.ok(cmd.output("out.mp4").getArgs().includes("libx264"));
});
