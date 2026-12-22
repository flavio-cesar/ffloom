import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { getEventListeners } from "node:events";
import os from "node:os";
import { PassThrough, Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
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
  assert.deepEqual(missing.seen, ["error"]);
  await assert.rejects(ffmpeg(clip, { cwd: file("nowhere") }).saveAsync("x.avi"), /folder in the "cwd" option/);
});

test("run() without an output throws at the call", () => {
  assert.throws(() => ffmpeg(clip).run(), /No output specified/);
  assert.throws(() => ffmpeg().input(null), /Invalid input/);
});

/** Runs a script on its own, to see whether the Node process survives and exits. */
function script(body) {
  const code = `const { PassThrough, Writable } = require("node:stream"); const ffmpeg = require("./dist/cjs/index.js");
    const source = () => ffmpeg("testsrc=s=32x32:d=0.2").inputFormat("lavfi").videoCodec("mpeg4").format("avi"); ${body}`;
  const root = fileURLToPath(new URL("..", import.meta.url));
  return spawnSync(process.execPath, ["-e", code], { cwd: root, encoding: "utf8", timeout: 20_000 });
}

test("streams that fail after the end do not crash the process", () => {
  const target = script(`const t = new PassThrough(); t.resume();
    source().on("end", () => { t.destroy(new Error("late")); setTimeout(() => console.log("alive"), 100); }).pipe(t, { end: false });`);
  assert.equal(target.stdout, "alive\n", target.stderr);
  const input = script(`const s = new PassThrough(); s.write("x");
    ffmpeg(s).output("x.avi").on("error", () => { s.destroy(new Error("late")); setTimeout(() => console.log("alive"), 100); }).run().kill();`);
  assert.equal(input.stdout, "alive\n", input.stderr);
});

test("a finished command does not keep the process open until its timeout", () => {
  const started = Date.now();
  const { stdout } = script(`const c = source(); c.options.timeout = 60; c.on("end", () => console.log("end")).pipe().resume();`);
  assert.equal(stdout, "end\n");
  assert.ok(Date.now() - started < 15_000);
});

test("no listeners are left on streams and signals", async () => {
  const sink = new PassThrough();
  sink.resume();
  const before = sink.listenerCount("close");
  const { signal } = new AbortController();
  for (let i = 0; i < 3; i += 1) {
    await pattern(0.2).format("avi").output(sink, { end: false }).runAsync({ signal });
  }
  assert.equal(sink.listenerCount("close"), before);
  assert.ok(sink.listenerCount("error") <= 2);
  assert.equal(getEventListeners(signal, "abort").length, 0);

  const source = fs.createReadStream(clip);
  const closing = source.listenerCount("close");
  const cmd = ffmpeg(source).output(file("s.avi"));
  await cmd.runAsync();
  assert.ok(source.listenerCount("close") <= closing);
});

test("only the last lines of the output are kept", async () => {
  const cmd = ffmpeg(clip, { stdoutLines: 3 });
  const { stderr } = await cmd.saveAsync(file("lines.avi"));
  assert.equal(stderr.split("\n").length, 3);
});

test("a failed kill() is not reported as a missing ffmpeg", async () => {
  const cmd = pattern(0.5, { realtime: true }).save(file("k.avi"));
  const done = outcome(cmd);
  await event(cmd, "start");
  cmd.ffmpegProc.emit("error", new Error("kill EPERM"));
  assert.equal((await done).type, "end");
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

test('kill("SIGTERM") works when ffmpeg does not read the keyboard', async () => {
  const deaf = pattern(30, { realtime: true }).outputOptions("-nostdin").save(file("deaf.avi"));
  const stopped = outcome(deaf);
  await event(deaf, "progress");
  const { pid } = deaf.ffmpegProc;
  deaf.kill("SIGTERM");
  assert.match((await stopped).err.message, /SIGTERM/);
  assert.equal(isAlive(pid), false);

  const source = new PassThrough();
  source.write(fs.readFileSync(clip));
  const fed = ffmpeg(source).videoCodec("mpeg4").save(file("fed.mp4"));
  const closed = outcome(fed);
  // The stream stays open, so ffmpeg still expects data when it is stopped. Not before "progress":
  // stopped before its first frame, FFmpeg 6 leaves an empty file, with or without ffloom.
  await event(fed, "progress");
  fed.kill("SIGTERM");
  assert.match((await closed).err.message, /SIGTERM/);
  assert.ok((await ffprobeAsync(file("fed.mp4"))).format.duration > 0);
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

const posix = { skip: process.platform === "win32" };
const program = (name, body) => {
  fs.writeFileSync(file(name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return file(name);
};

test("SIGTERM waits as long as ffmpeg needs, unless killTimeout sets a limit", posix, async () => {
  const slow = program("slow.sh", "trap 'sleep 4; exit 0' TERM\nwhile :; do sleep 0.1; done");
  const stop = async (options) => {
    const cmd = ffmpeg(clip, { ffmpegPath: slow, ...options }).save(file("t.avi"));
    const done = outcome(cmd);
    await event(cmd, "start");
    await new Promise((resolve) => setTimeout(resolve, 200));
    const started = Date.now();
    cmd.kill("SIGTERM");
    await done;
    return Date.now() - started;
  };
  assert.ok((await stop({})) >= 3900);
  assert.ok((await stop({ killTimeout: 300 })) < 3000);
});

test("a child that keeps the pipes open does not hold the command", posix, async () => {
  const cmd = ffmpeg(clip, { ffmpegPath: program("parent.sh", "sleep 8 &\nsleep 30") }).save(file("t.avi"));
  const done = outcome(cmd);
  await event(cmd, "start");
  const started = Date.now();
  cmd.kill();
  await done;
  assert.ok(Date.now() - started < 4000);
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
  let line;
  marks.on("start", (text) => (line = text));
  assert.equal((await outcome(marks)).type, "end");
  assert.match(line, /^ffmpeg -ss 0\.5 -i .* -ss 1 /); // Sorted: one seek, then the difference.
  assert.deepEqual(fs.readdirSync(folder).sort(), ["at-0.5.png", "at-1.5.png", "tn.png"]);
  assert.match((await outcome(ffmpeg(file("no.mp4")).screenshots(1, folder))).err.message, /No such file/);
  assert.throws(() => ffmpeg(clip).screenshots({ folder }), /neither a count nor a timemark/);
});

test("screenshots create their folder inside the command's cwd", async () => {
  const cmd = ffmpeg("clip.avi", { cwd: dir }).screenshots({ count: 1, folder: "relative" });
  assert.equal((await outcome(cmd)).type, "end");
  assert.ok(fs.existsSync(file("relative/tn.png")));
});

test("mergeToFile joins the inputs", async () => {
  const cmd = ffmpeg(clip).input(clip).mergeToFile(file("joined.avi"), dir);
  const { type, err } = await outcome(cmd);
  assert.equal(type, "end", err?.message);
  assert.equal((await ffprobeAsync(file("joined.avi"))).format.duration, 4);
});

test("niceness and priority, and renice() back to normal", async () => {
  const normal = os.getPriority();
  for (const option of ["niceness", "priority"]) {
    const cmd = pattern(30, { realtime: true });
    cmd.options[option] = 19;
    const done = outcome(cmd.save(file("nice.avi")));
    await event(cmd, "start");
    const { pid } = cmd.ffmpegProc;
    assert.ok(os.getPriority(pid) > normal, option);
    // Only an administrator can raise a priority on Linux and macOS.
    if (process.platform === "win32" && option === "niceness") {
      cmd.renice(0);
      assert.equal(os.getPriority(pid), 0);
    }
    cmd.kill();
    await done;
  }
});
