import type { ChildProcess } from "node:child_process";

/**
 * Call back once the process is gone and its output was read.
 *
 * When we killed it (`forced`), do not wait forever for "close": a launcher such as a
 * Chocolatey shim can die and leave its own child holding the pipes.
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
