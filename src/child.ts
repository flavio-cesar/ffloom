import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import type { Readable, Writable } from "node:stream";

export const ignore = () => {};

/**
 * A stream can still fail after ffmpeg is done, for example when the rest of a download is
 * cancelled. Without a listener, that would end the Node process.
 */
export function ignoreLateErrors(stream: Readable | Writable): void {
  if (!stream.listeners("error").includes(ignore)) stream.on("error", ignore);
}

/**
 * End a process at once. On Windows, ffmpeg is often a small launcher (Chocolatey, Scoop)
 * that starts the real program. Killing only the launcher would leave ffmpeg running.
 */
export function forceKill(child: ChildProcess): void {
  if (process.platform !== "win32" || child.pid === undefined) {
    child.kill("SIGKILL");
    return;
  }
  if (child.exitCode !== null || child.signalCode !== null) return;
  const last = () => child.kill("SIGKILL");
  // With the full path, a taskkill.exe left in the current folder is never used.
  const taskkill = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
  spawn(taskkill, ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" })
    .on("error", last)
    .on("exit", last);
}

/**
 * Call back once the process is gone and its output was read.
 *
 * When we killed it (`forced`), do not wait forever for "close": a program it started may
 * still be holding the pipes.
 */
export function onClosed(
  child: ChildProcess,
  forced: () => boolean,
  callback: (code: number | null, signal: NodeJS.Signals | null) => void
): void {
  let called = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finish = (code: number | null, signal: NodeJS.Signals | null) => {
    if (called) return;
    called = true;
    clearTimeout(timer);
    callback(code, signal);
  };
  child.on("close", finish);
  child.on("exit", (code, signal) => {
    if (!forced()) return;
    timer = setTimeout(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish(code, signal);
    }, 1000);
  });
}
