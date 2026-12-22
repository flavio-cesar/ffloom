import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PassThrough, Readable, Writable } from "node:stream";
import ffmpeg, { ffprobeAsync } from "../dist/esm/index.js";
import { event, isAlive, outcome, pattern, tempDir } from "./helpers.mjs";

const dir = tempDir();
const file = (name) => path.join(dir, name);
const clip = file("clip.avi");
test.before(() => pattern(2).saveAsync(clip));

test("listeners added after .save() receive every event", async () => {
  const cmd = ffmpeg(clip).save(file("later.avi"));
  const events = [];
  for (const name of ["start", "codecData", "progress", "stderr"]) {
    cmd.on(name, (...args) => events.push([name, args]));
  }
  const result = await outcome(cmd);
  assert.equal(result.type, "end");
  const first = (name) => events.find(([n]) => n === name)?.[1];
  assert.match(first("start")[0], /^ffmpeg -i .*clip\.avi -y /);
  const [data] = first("codecData");
  assert.equal(data.format, "avi");
  assert.match(data.video, /^mpeg4/);
  assert.equal(data.duration, "00:00:02.00");
  // FFmpeg 6 reports the time of the last frame, and FFmpeg 7 the end of the video.
  assert.ok(events.filter(([n]) => n === "progress").at(-1)[1][0].percent >= 90);
  assert.match(result.stderr, /Output #0/);
});

test("codecData describes each input", async () => {
  const cmd = ffmpeg(clip).input("sine=duration=0.2").inputFormat("lavfi").save(file("two.avi"));
  let inputs;
  cmd.on("codecData", (...args) => (inputs = args));
  assert.equal((await outcome(cmd)).type, "end");
  assert.equal(inputs.length, 2);
  assert.match(inputs[1].audio, /^pcm/);
});

test("stdout is delivered when the output is not a stream", async () => {
  const { stdout } = await ffmpeg(clip).frames(2).format("framemd5").output("-").runAsync();
  assert.match(stdout, /#format: frame checksums/);
});

test("a failing command emits one error with FFmpeg's message", async () => {
  const { type, err, stderr, seen } = await outcome(ffmpeg(file("missing.mp4")).save(file("x.avi")));
  assert.equal(type, "error");
  assert.deepEqual(seen, ["error"]);
  assert.match(err.message, /^ffmpeg exited with code \d+: .*No such file or directory/s);
  assert.match(stderr, /No such file/);
  assert.equal(err.code, "ERR_FFMPEG_EXIT");
});

test("a missing binary and a missing cwd are reported, not thrown", async () => {
  const missing = await outcome(ffmpeg(clip, { ffmpegPath: file("no-ffmpeg") }).save(file("x.avi")));
  assert.match(missing.err.message, /^Cannot find ffmpeg/);
  await assert.rejects(ffmpeg(clip, { cwd: file("nowhere") }).saveAsync("x.avi"), /folder in the "cwd" option/);
});

test("run() without an output throws at the call", () => {
  assert.throws(() => ffmpeg(clip).run(), /No output specified/);
  assert.throws(() => ffmpeg().input(null), /Invalid input/);
});

test("reads from a stream and writes to a stream", async () => {
  const sink = new PassThrough();
  const chunks = [];
  sink.on("data", (c) => chunks.push(c));
  const cmd = ffmpeg(fs.createReadStream(clip)).format("avi");
  const done = outcome(cmd);
  assert.equal(cmd.pipe(sink), sink);
  assert.equal((await done).type, "end");
  assert.ok(Buffer.concat(chunks).length > 1000);
});

test("pipe() creates the stream, and end: false keeps it open", async () => {
  const cmd = pattern(0.3).format("avi");
  const done = outcome(cmd);
  const stream = cmd.pipe({ end: false });
  stream.resume();
  assert.equal((await done).type, "end");
  assert.equal(stream.writableEnded, false);
});

test("MP4 to a stream fails with a hint about fragmented MP4", async () => {
  const cmd = pattern(0.3).format("mp4");
  const done = outcome(cmd);
  cmd.pipe().resume();
  assert.match((await done).err.message, /frag_keyframe\+empty_moov/);
});

test("an input stream error becomes an error event and ffmpeg exits", async () => {
  const source = new Readable({ read() {} });
  const cmd = ffmpeg(source).save(file("x.avi"));
  const done = outcome(cmd);
  await event(cmd, "start");
  const { pid } = cmd.ffmpegProc;
  source.destroy(new Error("disk unplugged"));
  const { err, seen } = await done;
  assert.equal(err.message, "Input stream error: disk unplugged");
  assert.equal(err.inputStreamError.message, "disk unplugged");
  assert.deepEqual(seen, ["error"]);
  assert.equal(isAlive(pid), false);
});

test("an input stream destroyed without an error does not hang", async () => {
  const source = new Readable({ read() {} });
  const promise = ffmpeg(source).saveAsync(file("x.avi"));
  setTimeout(() => source.destroy(), 100);
  await assert.rejects(promise, /closed before it ended/);
});

test("an input stream that was already read is refused", async () => {
  const source = Readable.from(["x"]);
  const cmd = ffmpeg(source).output(file("x.avi"));
  source.resume();
  await event(source, "end");
  await assert.rejects(cmd.runAsync(), /already consumed/);
});

test("a reader that leaves early stops ffmpeg", async () => {
  const sink = new PassThrough();
  const cmd = pattern(30, { realtime: true }).format("avi");
  const done = outcome(cmd);
  cmd.pipe(sink);
  await event(cmd, "start");
  const { pid } = cmd.ffmpegProc;
  sink.destroy();
  const { err, seen } = await done;
  assert.equal(err.message, "Output stream closed");
  assert.deepEqual(seen, ["error"]);
  assert.equal(isAlive(pid), false);
});

test("an output stream error becomes an error event", async () => {
  const sink = new Writable({ write: (_c, _e, cb) => cb(new Error("disk full")) });
  const cmd = pattern(1).format("avi");
  const done = outcome(cmd);
  cmd.pipe(sink);
  const { err } = await done;
  assert.equal(err.message, "Output stream error: disk full");
  assert.equal(err.outputStreamError.message, "disk full");
});

test("timeout kills ffmpeg and says so, once", async () => {
  const cmd = pattern(30, { realtime: true });
  cmd.options.timeout = 0.4;
  const { err, seen } = await outcome(cmd.save(file("slow.avi")));
  assert.equal(err.message, "process ran into a timeout (0.4s)");
  assert.deepEqual(seen, ["error"]);
});

test("kill() ends the process and releases the file", async () => {
  const cmd = pattern(30, { realtime: true }).save(file("killed.avi"));
  const done = outcome(cmd);
  await event(cmd, "progress");
  const { pid } = cmd.ffmpegProc;
  assert.equal(cmd.kill(), cmd);
  const { err, seen } = await done;
  assert.equal(err.message, "ffmpeg was killed with signal SIGKILL");
  assert.deepEqual(seen, ["error"]);
  assert.equal(isAlive(pid), false);
  assert.equal(cmd.ffmpegProc, undefined);
  fs.unlinkSync(file("killed.avi"));
});

test('kill("SIGTERM") leaves a finished, readable file', async () => {
  const cmd = pattern(30, { realtime: true }).save(file("stopped.mp4"));
  const done = outcome(cmd);
  await event(cmd, "progress");
  cmd.kill("SIGTERM");
  assert.equal((await done).err.message, "ffmpeg was killed with signal SIGTERM");
  const { format } = await ffprobeAsync(file("stopped.mp4"));
  assert.ok(format.duration > 0 && format.duration < 29);
});

test("kill() right after run() prevents the start, and without a process it only warns", async () => {
  let started = false;
  const cmd = pattern(1).save(file("never.avi")).on("start", () => (started = true));
  const done = outcome(cmd);
  cmd.kill();
  assert.match((await done).err.message, /SIGKILL/);
  assert.equal(started, false);
  const warnings = [];
  ffmpeg(clip, { logger: { warn: (m) => warnings.push(m) } }).kill();
  assert.match(warnings[0], /No running ffmpeg/);
});

test("pausing and resuming is not a failure", { skip: process.platform === "win32" }, async () => {
  const cmd = pattern(1, { realtime: true }).save(file("paused.avi"));
  const done = outcome(cmd);
  await event(cmd, "start");
  cmd.kill("SIGSTOP");
  setTimeout(() => cmd.kill("SIGCONT"), 200);
  assert.equal((await done).type, "end");
});

test("AbortSignal: before, during and after", async () => {
  await assert.rejects(pattern(1).saveAsync(file("a.avi"), { signal: AbortSignal.abort() }), {
    code: "ABORT_ERR",
  });
  assert.equal(fs.existsSync(file("a.avi")), false);

  const during = new AbortController();
  const cmd = pattern(30, { realtime: true });
  const promise = cmd.saveAsync(file("b.avi"), { signal: during.signal });
  await event(cmd, "progress");
  const { pid } = cmd.ffmpegProc;
  during.abort(new Error("user left"));
  await assert.rejects(promise, (e) => e.code === "ABORT_ERR" && e.cause.message === "user left");
  assert.equal(isAlive(pid), false);

  const after = new AbortController();
  await pattern(0.2).saveAsync(file("c.avi"), { signal: after.signal });
  after.abort();
  assert.ok(fs.statSync(file("c.avi")).size > 0);
});

test("a command can run again, and parallel promises settle on their own", async () => {
  const cmd = ffmpeg(clip).output(file("again.avi"));
  await cmd.runAsync();
  await cmd.runAsync();
  assert.equal(cmd.listenerCount("end") + cmd.listenerCount("error"), 0);

  const bad = ffmpeg(file("missing.mp4")).output(file("x.avi"));
  const results = await Promise.allSettled([bad.runAsync(), cmd.runAsync()]);
  assert.deepEqual(results.map((r) => r.status), ["rejected", "fulfilled"]);
});

test("file names with spaces, accents, percent and a leading dash", async () => {
  for (const name of ["com espaço e ação.avi", "100% pronto.avi", "-dash.avi", "it's.avi"]) {
    const cmd = pattern(0.2);
    cmd.options.cwd = dir;
    await cmd.saveAsync(name);
    const probed = await ffprobeAsync(name, { cwd: dir });
    assert.equal(probed.streams[0].codec_name, "mpeg4", name);
  }
});

test("a file path inside a filter, escaped as with fluent-ffmpeg", async () => {
  const escaped = clip.replace(/\\/g, "/").replace(/:/g, "\\\\:");
  await ffmpeg(clip)
    .complexFilter([{ filter: "movie", options: { filename: escaped }, outputs: "v" }], "v")
    .frames(1)
    .saveAsync(file("movie.avi"));
});

test("screenshots: percent timemarks, tokens, size and a single end event", async () => {
  const folder = file("nova pasta/shots");
  const cmd = ffmpeg(clip).screenshots({ count: 2, folder, filename: "%b-%00i-%r.png", size: "32x?" });
  let names;
  cmd.on("filenames", (list) => (names = list));
  const { type, seen, err } = await outcome(cmd);
  assert.equal(type, "end", err?.message);
  assert.deepEqual(seen, ["end"]);
  assert.deepEqual(names, ["clip-001-32x24.png", "clip-002-32x24.png"]);
  assert.deepEqual(fs.readdirSync(folder).sort(), names);
  assert.equal((await ffprobeAsync(path.join(folder, names[0]))).streams[0].width, 32);
});

test("screenshots: a number, seconds in any order and errors", async () => {
  const folder = file("n");
  assert.equal((await outcome(ffmpeg(clip).screenshots(1, folder))).type, "end");
  assert.deepEqual(fs.readdirSync(folder), ["tn.png"]);
  const marks = ffmpeg(clip).takeScreenshots({ timemarks: ["00:01.5", 0.5], folder, filename: "at-%s" });
  assert.equal((await outcome(marks)).type, "end");
  assert.deepEqual(fs.readdirSync(folder).sort(), ["at-0.5.png", "at-1.5.png", "tn.png"]);
  assert.match((await outcome(ffmpeg(file("no.mp4")).screenshots(1, folder))).err.message, /No such file/);
  assert.throws(() => ffmpeg(clip).screenshots({ folder }), /neither a count nor a timemark/);
});

test("mergeToFile joins the inputs", async () => {
  const cmd = ffmpeg(clip).input(clip).mergeToFile(file("joined.avi"), dir);
  const { type, err } = await outcome(cmd);
  assert.equal(type, "end", err?.message);
  assert.equal((await ffprobeAsync(file("joined.avi"))).format.duration, 4);
});

test("niceness changes the priority of ffmpeg", async () => {
  const os = await import("node:os");
  const cmd = pattern(30, { realtime: true });
  cmd.options.niceness = 10;
  const done = outcome(cmd.save(file("nice.avi")));
  await event(cmd, "start");
  assert.ok(os.getPriority(cmd.ffmpegProc.pid) > 0);
  cmd.kill();
  await done;
});
