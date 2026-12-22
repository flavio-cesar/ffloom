import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import ffmpeg, { ffprobeAsync } from "../dist/esm/index.js";
import { pattern, tempDir } from "./helpers.mjs";

const missingEnv = { FFMPEG_PATH: "/nowhere/ffmpeg", FFPROBE_PATH: "/nowhere/ffprobe" };

const clip = path.join(tempDir(), "clip.avi");
test.before(() => pattern(1).outputOptions("-metadata", "title=2024").saveAsync(clip));

const call = (fn) => new Promise((resolve) => fn((err, data) => resolve({ err, data })));

test("every fluent-ffmpeg signature of ffprobe", async () => {
  const forms = {
    "static(file, cb)": (cb) => ffmpeg.ffprobe(clip, cb),
    "static(file, index, cb)": (cb) => ffmpeg.ffprobe(clip, 0, cb),
    "static(file, options, cb)": (cb) => ffmpeg.ffprobe(clip, ["-count_frames"], cb),
    "static(file, index, options, cb)": (cb) => ffmpeg.ffprobe(clip, 0, ["-count_frames"], cb),
    "command(cb)": (cb) => ffmpeg(clip).ffprobe(cb),
    "command(index, cb)": (cb) => ffmpeg("other.avi").input(clip).ffprobe(1, cb),
    "command(options, cb)": (cb) => ffmpeg(clip).ffprobe(["-count_frames"], cb),
  };
  for (const [name, form] of Object.entries(forms)) {
    const { err, data } = await call(form);
    assert.equal(err, null, name);
    assert.equal(data.streams[0].nb_read_frames, name.includes("options") ? 10 : "N/A", name);
  }
});

test("numbers, N/A and tags have the types fluent-ffmpeg gives them", async () => {
  const { format, streams, chapters } = await ffprobeAsync(clip);
  assert.equal(format.duration, 1);
  assert.equal(format.size, fs.statSync(clip).size);
  assert.equal(streams[0].width, 64);
  assert.equal(streams[0].max_bit_rate, "N/A");
  assert.equal(streams[0].r_frame_rate, "10/1");
  assert.equal(streams[0].disposition.attached_pic, 0);
  assert.equal(format.tags.title, "2024");
  assert.deepEqual(chapters, []);
});

test("the same fields and values as ffprobe's text output, which fluent-ffmpeg reads", async () => {
  const source = () => ffmpeg("testsrc=s=64x48:d=1").inputFormat("lavfi").input("sine=d=1").inputFormat("lavfi");
  const make = {
    "a.mp4": source().videoCodec("mpeg4").audioCodec("aac"),
    "a.mkv": source().videoCodec("ffv1").audioCodec("pcm_s16le"),
    "a.png": source().frames(1).noAudio(),
    "a.wav": source().noVideo(),
  };
  for (const [name, command] of Object.entries(make)) {
    const file = path.join(path.dirname(clip), name);
    await command.saveAsync(file);
    const text = execFileSync(ffmpeg.resolveFfprobeExecutable(), ["-v", "error", "-show_streams", "-show_format", file], { encoding: "utf8" });
    const blocks = [...text.matchAll(/^\[(STREAM|FORMAT)\]\r?\n(.*?)^\[\/\1\]/gms)].map(([, , body]) =>
      Object.fromEntries(
        body.split(/\r?\n/).map((l) => l.match(/^([a-z][^=:]*)=(.*)$/)).filter(Boolean)
          .map(([, key, value]) => [key, /^\d+(\.\d+)?$/.test(value) ? Number(value) : value])
      )
    );
    const data = await ffprobeAsync(file);
    [...data.streams, data.format].forEach((ours, i) => {
      const { tags, disposition, side_data_list, level, ...plain } = ours;
      const { level: _, ...expected } = blocks[i]; // -99 or missing, depending on the release.
      assert.deepEqual(plain, expected, `${name}, block ${i}`);
    });
  }
});

test("errors carry ffprobe's own message", async () => {
  const { err, data } = await call((cb) => ffmpeg.ffprobe("missing.mp4", cb));
  assert.match(err.message, /^ffprobe exited with code \d+\n.*No such file/s);
  assert.equal(data, undefined);
  assert.match((await call((cb) => ffmpeg().ffprobe(cb))).err.message, /No input specified/);
  assert.match((await call((cb) => ffmpeg(clip).ffprobe(3, cb))).err.message, /Invalid input index/);
  await assert.rejects(ffprobeAsync(clip, { ffprobePath: "no-such-ffprobe" }), /^FfloomError: Cannot find ffprobe/);
  assert.throws(() => ffmpeg.ffprobe(clip), /needs a callback/);
});

test("streams: reads one, and reports its failure", async () => {
  const data = await ffprobeAsync(fs.createReadStream(clip));
  assert.equal(data.streams[0].codec_name, "mpeg4");
  const broken = new Readable({ read() {} });
  setTimeout(() => broken.destroy(new Error("gone")), 50);
  await assert.rejects(ffprobeAsync(broken), /Input stream error: gone/);
});

test("a command looks for its input in its own cwd", async () => {
  const command = ffmpeg(path.basename(clip), { cwd: path.dirname(clip) });
  assert.equal((await command.ffprobeAsync()).format.duration, 1);
});

test("which ffprobe: next to the configured ffmpeg, and never from a wrong variable", () => {
  const folder = path.join(path.dirname(clip), "tools");
  fs.mkdirSync(folder);
  for (const name of ["ffmpeg.exe", "ffprobe.exe"]) fs.writeFileSync(path.join(folder, name), "");
  const { env } = process;
  try {
    process.env = { ...env, ...missingEnv };
    assert.doesNotMatch(ffmpeg.resolveFfmpegExecutable() + ffmpeg.resolveFfprobeExecutable(), /nowhere/);
    assert.equal(ffmpeg.resolveFfprobeExecutable(undefined, path.join(folder, "ffmpeg.exe")), path.join(folder, "ffprobe.exe"));
    ffmpeg.setFfmpegPath(path.join(folder, "ffmpeg.exe"));
    assert.equal(ffmpeg.resolveFfprobeExecutable(), path.join(folder, "ffprobe.exe"));
  } finally {
    ffmpeg.setFfmpegPath(null);
    process.env = env;
  }
});

test("abort and timeout stop ffprobe", async () => {
  const idle = () => new Readable({ read() {} });
  const signal = AbortSignal.timeout(100);
  await assert.rejects(ffprobeAsync(idle(), { signal }), { code: "ABORT_ERR" });
  await assert.rejects(ffprobeAsync(idle(), { timeout: 100 }), { code: "ERR_FFPROBE_TIMEOUT" });
});

test("a stream that fails after ffprobe is done does not crash the process", () => {
  const code = `const f=require("./dist/cjs/index.js"); const s=require("node:fs").createReadStream(${JSON.stringify(clip)});
    f.ffprobeAsync(s).then(()=>{s.emit("error",new Error("late"));console.log("alive")});`;
  const { stdout, stderr } = spawnSync(process.execPath, ["-e", code], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" });
  assert.equal(stdout, "alive\n", stderr);
});

test("which ffprobe: the .exe of a Windows path can be left out", { skip: process.platform !== "win32" }, () => {
  const folder = tempDir();
  fs.writeFileSync(path.join(folder, "ffprobe.exe"), "");
  assert.equal(ffmpeg.resolveFfprobeExecutable(undefined, path.join(folder, "ffmpeg")), path.join(folder, "ffprobe.exe"));
});

test("an exception in the callback is a normal uncaught exception", async () => {
  const code = `const f=require("./dist/cjs/index.js");
    process.on("uncaughtException",(e)=>{console.log("caught",e.message);process.exit(0)});
    f.ffprobe("missing.mp4",()=>{throw new Error("mine")});`;
  const { stdout } = spawnSync(process.execPath, ["-e", code], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" });
  assert.match(stdout, /caught mine/);
});

test("capability lists", async () => {
  const codecs = (await call((cb) => ffmpeg.getAvailableCodecs(cb))).data;
  assert.deepEqual([codecs.mpeg4.type, codecs.mpeg4.canDecode, codecs.mpeg4.canEncode], ["video", true, true]);
  const encoders = (await call((cb) => ffmpeg.availableEncoders(cb))).data;
  assert.equal(encoders.aac.type, "audio");
  const formats = (await call((cb) => ffmpeg().availableFormats(cb))).data;
  assert.deepEqual([formats.avi.canDemux, formats.avi.canMux], [true, true]);
  assert.equal(formats.lavfi.canDemux, true); // fluent-ffmpeg #1282
  const filters = (await call((cb) => ffmpeg.getAvailableFilters(cb))).data;
  assert.deepEqual(filters.scale, { ...filters.scale, input: "video", multipleInputs: false, output: "video" });
  assert.equal(filters.overlay.multipleInputs, true);
});
