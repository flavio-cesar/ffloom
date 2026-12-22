import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import ffmpeg from "../dist/esm/index.js";

/** A temp folder whose name has a space and accents, removed at the end of the file. */
export function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ffloom ação "));
  after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
}

/** Synthetic video. `realtime` makes ffmpeg take as long as the video lasts. */
export function pattern(seconds = 1, { realtime = false, size = "64x48" } = {}) {
  const cmd = ffmpeg(`testsrc=size=${size}:rate=10:duration=${seconds}`).inputFormat("lavfi");
  if (realtime) cmd.native();
  return cmd.videoCodec("mpeg4").outputOptions("-threads 1");
}

/** Resolves with the event that ended the command, and counts repeated endings. */
export function outcome(cmd) {
  const seen = [];
  return new Promise((resolve) => {
    const done = (type) => (...args) => {
      seen.push(type);
      const [err, stdout, stderr] = type === "error" ? args : [null, ...args];
      if (seen.length === 1) setTimeout(() => resolve({ type, err, stdout, stderr, seen }), 60);
    };
    cmd.on("end", done("end")).on("error", done("error"));
  });
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export const event = (emitter, name) => new Promise((resolve) => emitter.once(name, resolve));
