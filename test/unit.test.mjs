import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import ffmpeg, { FfmpegCommand, NotSupportedError, setFfmpegPath, timemarkToSeconds } from "../dist/esm/index.js";

const require = createRequire(import.meta.url);
const cjs = require("../dist/cjs/index.js");
const { LineRing } = require("../dist/cjs/lines.js");
const { CodecDataParser, parseProgressLine } = require("../dist/cjs/progress.js");
const { normalizeFfprobeJson } = require("../dist/cjs/ffprobe.js");
const args = (cmd) => cmd.output("o.mp4").getArgs().slice(cmd.getArgs().indexOf("-y") + 1, -1);

test("ESM and CommonJS are the same library", () => {
  assert.equal(ffmpeg, cjs);
  assert.equal(cjs.default, cjs);
  const command = new ffmpeg("in.mp4");
  assert.ok(command instanceof ffmpeg && command instanceof FfmpegCommand);
  assert.ok(cjs("in.mp4") instanceof FfmpegCommand);
  ffmpeg.prototype.custom = () => "mine";
  assert.equal(ffmpeg().custom(), "mine");
  delete ffmpeg.prototype.custom;
});

test("a command is never a thenable", async () => {
  assert.equal("then" in ffmpeg("in.mp4"), false);
  assert.ok((await (async () => ffmpeg("in.mp4"))()) instanceof FfmpegCommand);
});

test("setFfmpegPath: global, per command and reset", () => {
  try {
    setFfmpegPath("/global/ffmpeg");
    assert.equal(cjs.getConfiguredFfmpegPath(), "/global/ffmpeg");
    const own = ffmpeg("in.mp4", { ffmpegPath: "/own/ffmpeg" });
    assert.equal(own.options.ffmpegPath, "/own/ffmpeg");
    // fluent-ffmpeg shares the path set on any command.
    ffmpeg().setFfmpegPath("/shared/ffmpeg");
    assert.equal(ffmpeg.resolveFfmpegExecutable(), "/shared/ffmpeg");
  } finally {
    setFfmpegPath(null);
  }
});

test("differences from fluent-ffmpeg that fix a command it would break", () => {
  // Values with spaces stay whole. fluent-ffmpeg cuts "title=My Movie" in two.
  assert.deepEqual(args(ffmpeg("i").outputOptions(["-metadata", "title=My Movie"])), ["-metadata", "title=My Movie"]);
  // fluent-ffmpeg passes this one as a single, invalid argument.
  assert.deepEqual(args(ffmpeg("i").outputOptions("-metadata title=A B C")), ["-metadata", "title=A B C"]);
  // "1.5M" became "1.5Mk".
  assert.deepEqual(args(ffmpeg("i").videoBitrate("1.5M")), ["-b:v", "1.5M"]);
  // Stream specifiers became link labels: "[0:v]".
  assert.deepEqual(args(ffmpeg("i").map("0:v").map("1:a:0?").map("-0:s")).filter((a) => a !== "-map"), ["0:v", "1:a:0?", "-0:s"]);
  // A bare number is still a label, as before.
  assert.deepEqual(args(ffmpeg("i").map("1")), ["-map", "[1]"]);
  // Characters that end a filter are quoted, unless the caller already escaped them.
  assert.deepEqual(args(ffmpeg("i").videoFilters({ filter: "x", options: { a: "1;2", b: "\\[3", c: "'4,5'" } })), ["-vf", "x=a='1;2':b=\\[3:c='4,5'"]);
});

test("a clone has its own options", () => {
  const original = ffmpeg("in.mp4").inputOptions("-re");
  original.clone().inputOptions("-an").videoCodec("copy");
  assert.deepEqual(original.output("o").getArgs(), ["-re", "-i", "in.mp4", "-y", "o"]);
});

test("mistakes throw at the call that is wrong", () => {
  assert.throws(() => ffmpeg(Buffer.alloc(9e6)), /not a buffer or a list/);
  assert.throws(() => ffmpeg("i").size("big"), /Invalid size specified: big/);
  assert.throws(() => ffmpeg("i").aspect("wide"), /Invalid aspect ratio: wide/);
  assert.throws(() => ffmpeg("i").output(""), /Invalid output/);
  assert.throws(() => ffmpeg().inputOptions("-re"), /No input specified/);
  const { PassThrough } = require("node:stream");
  assert.throws(() => ffmpeg(new PassThrough()).input(new PassThrough()), /Only one input stream/);
  assert.throws(() => ffmpeg("i").output(new PassThrough()).output(new PassThrough()), /Only one output stream/);
});

test("what was left out says what to do instead", () => {
  for (const call of [
    () => ffmpeg("i").flvmeta(),
    () => ffmpeg("i").updateFlvMetadata(),
    () => ffmpeg("i").preset("divx"),
    () => ffmpeg.setFlvtoolPath("x"),
  ]) {
    assert.throws(call, (e) => e instanceof NotSupportedError && e.code === "ERR_NOT_SUPPORTED" && e.alternative.length > 20);
  }
});

test("a clone after output() starts with a blank output", () => {
  const copy = ffmpeg("in.mp4").inputOptions("-re").size("50%").output("x.mp4").clone();
  assert.deepEqual(copy.output("y.mp4").getArgs(), ["-re", "-i", "in.mp4", "-y", "y.mp4"]);
});

test("timemarkToSeconds", () => {
  for (const [mark, seconds] of [["00:01:30.50", 90.5], ["1:30", 90], ["12.5", 12.5], [7, 7], ["-00:00:01.0", -1], ["N/A", null], ["abc", null]]) {
    assert.equal(timemarkToSeconds(mark), seconds, String(mark));
  }
});

test("progress lines of FFmpeg 6 to 9", () => {
  const line = "frame=  150 fps= 60 q=28.0 size=     256KiB time=00:00:05.00 bitrate= 419.4kbits/s speed=2.0x elapsed=0:00:02.50";
  assert.deepEqual(parseProgressLine(line, 10), {
    frames: 150, currentFps: 60, currentKbps: 419.4, targetSize: 256, timemark: "00:00:05.00", percent: 50,
  });
  const na = parseProgressLine("size=N/A time=N/A bitrate=N/A speed=N/A", 10);
  assert.deepEqual([na.targetSize, na.currentKbps, na.percent], [0, 0, undefined]);
  assert.equal(parseProgressLine(line, 2).percent, 100);
  assert.equal(parseProgressLine("[Parsed_x] pts_time=3 time=00:00:01"), null);
});

test("codec data: audio and video of the inputs only", () => {
  const parser = new CodecDataParser();
  const lines = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'a.mp4':
  Duration: 00:00:02.00, start: 0.000000, bitrate: 100 kb/s
  Stream #0:0[0x1](und): Video: h264 (High), yuv420p, 64x48
  Stream #0:1[0x2](und): Audio: aac (LC), 48000 Hz, stereo
Stream mapping:
Output #0, avi, to 'b.avi':`.split("\n");
  const [data] = lines.map((l) => parser.feed(l)).filter(Boolean);
  assert.equal(parser.durationSeconds, 2);
  const two = new CodecDataParser();
  for (const l of ["Input #0, avi, from 'a':", "  Duration: 00:00:04.00, x", "Input #1, avi, from 'b':", "  Duration: 00:00:09.00, x"]) two.feed(l);
  assert.equal(two.durationSeconds, 4);
  assert.deepEqual(data, [{
    format: "mov,mp4,m4a,3gp,3g2,mj2", duration: "00:00:02.00",
    video: "h264 (High)", video_details: ["h264 (High)", "yuv420p", "64x48"],
    audio: "aac (LC)", audio_details: ["aac (LC)", "48000 Hz", "stereo"],
  }]);
});

test("output lines: any line ending, split anywhere, and a limit", () => {
  const seen = [];
  const ring = new LineRing(2, (l) => seen.push(l));
  for (const chunk of ["a\r", "\nb", "\n", "p1\rp2\r", "end"]) ring.append(chunk);
  assert.deepEqual(seen, ["a", "b", "p1", "p2"]); // Progress is reported without waiting.
  ring.close();
  assert.equal(String(ring), "p2\nend");

  // 40 MB without a line break must not take quadratic time.
  const big = new LineRing(0);
  const chunk = "x".repeat(65536);
  const started = Date.now();
  for (let i = 0; i < 640; i += 1) big.append(chunk);
  assert.ok(Date.now() - started < 1000);
  assert.equal(String(big).length, 640 * 65536);
});

test("ffprobe JSON gets fluent-ffmpeg's numbers and N/A", () => {
  const { format, streams, chapters } = normalizeFfprobeJson({
    format: { duration: "12.345000", size: "1048576", tags: { track: "3" } },
    streams: [{ index: 0, codec_type: "audio", sample_rate: "48000", id: "0x1", profile: "LC" }],
    chapters: [{ id: 0, start_time: "0.000", tags: { title: "One" } }],
  });
  assert.deepEqual([format.duration, format.size, format.bit_rate, format.tags.track], [12.345, 1048576, "N/A", "3"]);
  assert.deepEqual([streams[0].sample_rate, streams[0].id, streams[0].nb_frames], [48000, "0x1", "N/A"]);
  assert.equal(chapters[0].start_time, 0);
  assert.deepEqual([chapters[0].tags.title, chapters[0]["TAG:title"]], ["One", "One"]);
  const phone = normalizeFfprobeJson({
    streams: [
      { codec_type: "video", side_data_list: [{ side_data_type: "Display Matrix", rotation: 90 }] },
      { codec_type: "video", side_data_list: [{ rotation: -90 }] },
    ],
  }).streams;
  assert.deepEqual(phone.map((s) => s.rotation), [90, "-90"]); // The types fluent-ffmpeg gives.
  assert.deepEqual(normalizeFfprobeJson({}), { streams: [], format: {}, chapters: [] });
});
