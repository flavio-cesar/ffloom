import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import ffloom, { ffprobeAsync } from "../dist/esm/index.js";

test("integration: lavfi encode (fixes fluent-ffmpeg #1282), saveAsync, and ffprobeAsync", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ffloom-int-"));
  const outMp4 = path.join(tmpDir, "synthetic.mp4");

  try {
    const progressEvents = [];
    const cmd = ffloom("color=c=blue:s=160x120:d=1.0")
      .inputFormat("lavfi")
      .videoCodec("libx264")
      .fps(25)
      .outputOptions(["-pix_fmt", "yuv420p"]);

    cmd.on("progress", (p) => progressEvents.push(p));

    await cmd.saveAsync(outMp4);
    assert.equal(fs.existsSync(outMp4), true);
    assert.ok(fs.statSync(outMp4).size > 1000);

    // Probe with ffprobeAsync and verify numeric coercion (ADR-07)
    const meta = await ffprobeAsync(outMp4);
    assert.equal(typeof meta.format.duration, "number");
    assert.ok(meta.format.duration >= 0.9 && meta.format.duration <= 1.2);
    const vStream = meta.streams.find((s) => s.codec_type === "video");
    assert.ok(vStream);
    assert.equal(vStream.codec_name, "h264");
    assert.equal(vStream.width, 160);
    assert.equal(vStream.height, 120);

    // Classic EventEmitter .save() chaining still returns `this` (ADR-05)
    const outResized = path.join(tmpDir, "resized.mp4");
    await new Promise((resolve, reject) => {
      const ret = ffloom(outMp4)
        .size("80x?")
        .videoCodec("libx264")
        .outputOptions(["-pix_fmt", "yuv420p"])
        .save(outResized);

      assert.equal("then" in ret, false);
      ret.on("end", resolve).on("error", reject);
    });

    const resizedMeta = await ffprobeAsync(outResized);
    assert.equal(resizedMeta.streams[0].width, 80);
    assert.equal(resizedMeta.streams[0].height, 60);

    // Screenshots real PNG output
    const shotDir = path.join(tmpDir, "shots");
    await new Promise((resolve, reject) => {
      ffloom(outMp4)
        .screenshots({ timemarks: [0.2], folder: shotDir, filename: "thumb_%i.png" })
        .on("end", resolve)
        .on("error", reject);
    });
    assert.equal(fs.existsSync(path.join(shotDir, "thumb_1.png")), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("integration: pipe() fragmented MP4 to PassThrough stream", async () => {
  const chunks = [];
  const sink = new PassThrough();
  sink.on("data", (c) => chunks.push(c));

  await new Promise((resolve, reject) => {
    const cmd = ffloom("color=c=red:s=64x64:d=0.4")
      .inputFormat("lavfi")
      .videoCodec("libx264")
      .format("mp4")
      .outputOptions(["-pix_fmt", "yuv420p", "-movflags", "frag_keyframe+empty_moov"]);

    cmd.on("error", reject);
    sink.on("finish", resolve);
    cmd.pipe(sink);
  });

  const totalBytes = Buffer.concat(chunks).length;
  assert.ok(totalBytes > 500, `Expected fragmented MP4 bytes > 500, got ${totalBytes}`);
});

test("integration: AbortSignal cancels long ffmpeg run cleanly", async () => {
  const ac = new AbortController();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ffloom-abort-"));
  const outMp4 = path.join(tmpDir, "aborted.mp4");

  try {
    setTimeout(() => ac.abort(new Error("user cancelled")), 250);
    await assert.rejects(
      () =>
        ffloom("testsrc=size=320x240:duration=30")
          .inputFormat("lavfi")
          .videoCodec("libx264")
          .saveAsync(outMp4, { signal: ac.signal }),
      (err) => err && err.code === "ABORT_ERR"
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
