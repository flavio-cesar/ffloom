import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { FfloomError } from "./errors.js";
import { resolveFfprobeExecutable } from "./state.js";
import type {
  FfprobeChapter,
  FfprobeData,
  FfprobeFormat,
  FfprobeOptions,
  FfprobeStream,
} from "./types.js";

const NUMERIC_FORMAT_FIELDS = new Set([
  "nb_streams",
  "nb_programs",
  "start_time",
  "duration",
  "size",
  "bit_rate",
  "probe_score",
]);

const NUMERIC_STREAM_FIELDS = new Set([
  "index",
  "width",
  "height",
  "coded_width",
  "coded_height",
  "has_b_frames",
  "sample_rate",
  "channels",
  "bits_per_sample",
  "bits_per_raw_sample",
  "start_pts",
  "start_time",
  "duration_ts",
  "duration",
  "bit_rate",
  "max_bit_rate",
  "nb_frames",
  "nb_read_frames",
  "nb_read_packets",
]);

const NUMERIC_CHAPTER_FIELDS = new Set([
  "id",
  "start",
  "start_time",
  "end",
  "end_time",
]);

function coerceNumericValue(val: unknown): unknown {
  if (typeof val === "number") return val;
  if (typeof val !== "string") return val;
  const trimmed = val.trim();
  if (trimmed === "" || trimmed === "N/A") return "N/A";
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : val;
}

function normalizeRecord<T extends Record<string, unknown>>(
  raw: Record<string, unknown> | undefined,
  numericKeys: Set<string>
): T {
  const out: Record<string, unknown> = {};
  if (!raw || typeof raw !== "object") {
    return out as T;
  }
  for (const [k, v] of Object.entries(raw)) {
    out[k] = numericKeys.has(k) ? coerceNumericValue(v) : v;
  }
  return out as T;
}

/**
 * Normalize ffprobe -print_format json output so numeric strings match
 * fluent-ffmpeg's legacy contract (ADR-07).
 */
export function normalizeFfprobeJson(raw: unknown): FfprobeData {
  const obj = (raw && typeof raw === "object" ? raw : {}) as {
    streams?: Array<Record<string, unknown>>;
    format?: Record<string, unknown>;
    chapters?: Array<Record<string, unknown>>;
  };

  const streams: FfprobeStream[] = Array.isArray(obj.streams)
    ? obj.streams.map((s) => normalizeRecord<FfprobeStream>(s, NUMERIC_STREAM_FIELDS))
    : [];

  const format: FfprobeFormat = normalizeRecord<FfprobeFormat>(
    obj.format,
    NUMERIC_FORMAT_FIELDS
  );

  const chapters: FfprobeChapter[] = Array.isArray(obj.chapters)
    ? obj.chapters.map((c) => normalizeRecord<FfprobeChapter>(c, NUMERIC_CHAPTER_FIELDS))
    : [];

  return { streams, format, chapters };
}

function isReadableStream(input: unknown): input is Readable {
  return Boolean(
    input && typeof input === "object" && typeof (input as Readable).pipe === "function"
  );
}

export async function ffprobeAsync(
  input: string | Readable,
  options: FfprobeOptions = {}
): Promise<FfprobeData> {
  const bin = resolveFfprobeExecutable(options.ffprobePath);
  const extraArgs = options.args ?? [];
  const isStream = isReadableStream(input);
  const target = isStream ? "pipe:0" : input;

  const args = [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    "-show_chapters",
    ...extraArgs,
    target,
  ];

  return new Promise<FfprobeData>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(
        new FfloomError("ffprobe aborted before start", {
          code: "ABORT_ERR",
          cause: options.signal.reason,
        })
      );
      return;
    }

    const child = spawn(bin, args, {
      windowsHide: true,
      stdio: [isStream ? "pipe" : "ignore", "pipe", "pipe"],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (options.signal) {
        options.signal.removeEventListener("abort", onAbort);
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore already-exited process.
      }
      fail(
        new FfloomError("ffprobe aborted", {
          code: "ABORT_ERR",
          cause: options.signal?.reason,
        })
      );
    };

    if (options.signal) {
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    if (options.timeout && options.timeout > 0) {
      timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore already-exited process.
        }
        fail(
          new FfloomError(`ffprobe timed out after ${options.timeout}ms`, {
            code: "ERR_FFPROBE_TIMEOUT",
          })
        );
      }, options.timeout);
    }

    if (isStream && child.stdin) {
      child.stdin.on("error", (err: NodeJS.ErrnoException) => {
        // Ignore expected EPIPE/ECONNRESET once ffprobe finishes probing headers.
        if (err.code !== "EPIPE" && err.code !== "ECONNRESET") {
          fail(new FfloomError(`ffprobe stdin error: ${err.message}`, { cause: err }));
        }
      });
      input.pipe(child.stdin);
    }

    child.stdout?.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

    child.on("error", (err) => {
      fail(
        new FfloomError(`Cannot spawn ffprobe ("${bin}"): ${err.message}`, {
          code: "ERR_FFPROBE_SPAWN",
          cause: err,
        })
      );
    });

    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      cleanup();

      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const stderr = Buffer.concat(stderrChunks).toString("utf8");

      if (code !== 0) {
        reject(
          new FfloomError(
            `ffprobe exited with code ${code}${stderr ? `: ${stderr.trim()}` : ""}`,
            {
              code: "ERR_FFPROBE_EXIT",
              exitCode: code,
              signal,
              stderr,
            }
          )
        );
        return;
      }

      try {
        const parsed = JSON.parse(stdout);
        resolve(normalizeFfprobeJson(parsed));
      } catch (err) {
        reject(
          new FfloomError("Failed to parse ffprobe JSON output", {
            code: "ERR_FFPROBE_PARSE",
            stderr,
            cause: err,
          })
        );
      }
    });
  });
}

export type FfprobeCallback = (err: Error | null, data?: FfprobeData) => void;

export function ffprobe(input: string | Readable, callback: FfprobeCallback): void;
export function ffprobe(
  input: string | Readable,
  options: FfprobeOptions | string[],
  callback: FfprobeCallback
): void;
export function ffprobe(
  input: string | Readable,
  optionsOrCallback: FfprobeOptions | string[] | FfprobeCallback,
  maybeCallback?: FfprobeCallback
): void {
  let options: FfprobeOptions = {};
  let callback: FfprobeCallback;

  if (typeof optionsOrCallback === "function") {
    callback = optionsOrCallback;
  } else if (Array.isArray(optionsOrCallback)) {
    options = { args: optionsOrCallback };
    callback = maybeCallback!;
  } else {
    options = optionsOrCallback ?? {};
    callback = maybeCallback!;
  }

  ffprobeAsync(input, options).then(
    (data) => callback(null, data),
    (err) => callback(err instanceof Error ? err : new Error(String(err)))
  );
}
