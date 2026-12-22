import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { forceKill, ignore, ignoreLateErrors, onClosed } from "./child.js";
import { FfloomError } from "./errors.js";
import { resolveFfprobeExecutable } from "./state.js";
import type { FfprobeData, FfprobeOptions } from "./types.js";

type Json = Record<string, unknown>;

/**
 * fluent-ffmpeg reads ffprobe's text output, which prints a marker for values it does not
 * know. The JSON output leaves those fields out, so they are put back here.
 */
const markers = (value: string, fields: string) =>
  Object.fromEntries(fields.split(" ").map((field) => [field, value]));

const MISSING_IN_FORMAT = markers("N/A", "start_time duration size bit_rate");
const MISSING_IN_STREAM = markers(
  "N/A",
  "id start_pts start_time duration_ts duration bit_rate max_bit_rate bits_per_raw_sample " +
    "nb_frames nb_read_frames nb_read_packets"
);
const MISSING_IN_AUDIO = { ...MISSING_IN_STREAM, ...markers("unknown", "profile channel_layout") };
const MISSING_IN_VIDEO = {
  ...MISSING_IN_STREAM,
  ...markers("N/A", "sample_aspect_ratio display_aspect_ratio"),
  ...markers("unknown", "profile color_range color_space color_transfer color_primaries field_order"),
  chroma_location: "unspecified",
};

/**
 * fluent-ffmpeg turns plain decimal values into numbers. It leaves tags and negative
 * values as text.
 */
function convert(raw: Json, missing: Json = {}): Json {
  const out: Json = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value)) out[key] = Number(value);
    else out[key] = typeof value === "number" && value < 0 ? String(value) : value;
  }
  return { ...missing, ...out };
}

/** Side data, such as the rotation of a phone video, is also available in the stream itself. */
function convertStream(raw: Json): Json {
  const missing =
    raw.codec_type === "video"
      ? MISSING_IN_VIDEO
      : raw.codec_type === "audio"
        ? MISSING_IN_AUDIO
        : MISSING_IN_STREAM;
  const sideData = (raw.side_data_list ?? []) as Json[];
  return { ...convert(Object.assign({}, ...sideData)), ...convert(raw, missing) };
}

/** Chapter tags are in `tags` and, as in fluent-ffmpeg, in keys such as "TAG:title". */
function convertChapter(raw: Json): Json {
  const tags = Object.entries((raw.tags ?? {}) as Json).map(([key, value]) => [`TAG:${key}`, value]);
  return { ...convert(raw), ...Object.fromEntries(tags) };
}

/** Give ffprobe's JSON the types and "N/A" markers fluent-ffmpeg users expect. */
export function normalizeFfprobeJson(raw: unknown): FfprobeData {
  const data = (raw ?? {}) as { streams?: Json[]; format?: Json; chapters?: Json[] };
  return {
    streams: (data.streams ?? []).map(convertStream),
    format: data.format ? convert(data.format, MISSING_IN_FORMAT) : {},
    chapters: (data.chapters ?? []).map(convertChapter),
  } as unknown as FfprobeData;
}

export function ffprobeAsync(
  input: string | Readable,
  options: FfprobeOptions = {}
): Promise<FfprobeData> {
  return new Promise<FfprobeData>((resolve, reject) => {
    const { signal } = options;
    const aborted = () =>
      new FfloomError("ffprobe was aborted", { code: "ABORT_ERR", cause: signal?.reason });
    if (signal?.aborted) return reject(aborted());

    const stream = typeof input === "string" ? null : input;
    if (stream && (stream.destroyed || stream.readableEnded)) {
      return reject(
        new FfloomError("Input stream error: the stream was already consumed or destroyed", {
          code: "ERR_INPUT_STREAM",
        })
      );
    }

    const bin = resolveFfprobeExecutable(options.ffprobePath, options.ffmpegPath);
    const child = spawn(
      bin,
      [
        ...["-v", "error", "-print_format", "json"],
        ...["-show_format", "-show_streams", "-show_chapters"],
        ...(options.args ?? []).map(String),
        ...["-i", stream ? "pipe:0" : (input as string)],
      ],
      { cwd: options.cwd, windowsHide: true, stdio: [stream ? "pipe" : "ignore", "pipe", "pipe"] }
    );

    let stdout = "";
    let stderr = "";
    let failure: FfloomError | null = null;
    let settled = false;

    const settle = (err: FfloomError | null, data?: FfprobeData) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (stream) {
        ignoreLateErrors(stream);
        stream.off("error", onInputError);
      }
      if (err) reject(err);
      else resolve(data!);
    };
    /** Stop ffprobe and report `err` once the process is gone. */
    const stop = (err: FfloomError) => {
      failure ??= err;
      forceKill(child);
    };
    const onAbort = () => stop(aborted());
    const onInputError = (cause: Error) => {
      const err = new FfloomError(`Input stream error: ${cause.message}`, {
        code: "ERR_INPUT_STREAM",
        cause,
      });
      err.inputStreamError = cause;
      stop(err);
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = options.timeout
      ? setTimeout(
          () =>
            stop(
              new FfloomError(`ffprobe timed out after ${options.timeout}ms`, {
                code: "ERR_FFPROBE_TIMEOUT",
              })
            ),
          options.timeout
        )
      : undefined;

    if (stream && child.stdin) {
      stream.on("error", onInputError);
      // ffprobe closes stdin as soon as it has read enough. That is not an error.
      child.stdin.on("error", ignore);
      child.stdin.on("close", () => {
        stream.unpipe(child.stdin!);
        stream.pause();
      });
      stream.pipe(child.stdin);
    }

    child.stdout!.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr!.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", (cause) =>
      settle(
        failure ??
          new FfloomError(`Cannot find ffprobe ("${bin}"): ${cause.message}`, {
            code: "ERR_FFPROBE_SPAWN",
            cause,
          })
      )
    );
    onClosed(child, () => failure !== null, (exitCode, exitSignal) => {
      if (failure) return settle(failure);
      if (exitCode !== 0) {
        const reason = exitSignal
          ? `ffprobe was killed with signal ${exitSignal}`
          : `ffprobe exited with code ${exitCode}`;
        return settle(
          new FfloomError(stderr.trim() ? `${reason}\n${stderr.trim()}` : reason, {
            code: "ERR_FFPROBE_EXIT",
            exitCode,
            signal: exitSignal,
            stderr,
          })
        );
      }
      let data: FfprobeData;
      try {
        data = normalizeFfprobeJson(JSON.parse(stdout));
      } catch (cause) {
        return settle(
          new FfloomError("Failed to parse ffprobe JSON output", {
            code: "ERR_FFPROBE_PARSE",
            stderr,
            cause,
          })
        );
      }
      settle(null, data);
    });
  });
}

export type FfprobeCallback = (err: any, data: FfprobeData) => void;

/** Run a callback outside the promise chain, so an exception in it is a normal uncaught one. */
export function toCallback<T>(promise: Promise<T>, callback: (err: any, data: T) => void): void {
  promise.then(
    (data) => setImmediate(callback, null, data),
    (err) => setImmediate(callback, err, undefined as T)
  );
}

/** Split fluent-ffmpeg's `([index], [options], callback)` arguments. */
export function parseProbeArguments(args: unknown[]): {
  index?: number;
  options: FfprobeOptions;
  callback: FfprobeCallback;
} {
  const callback = args[args.length - 1];
  if (typeof callback !== "function") {
    throw new FfloomError("ffprobe() needs a callback. Use ffprobeAsync() to get a promise.", {
      code: "ERR_INVALID_ARG",
    });
  }
  const rest = args.slice(0, -1);
  const index = rest.find((a): a is number => typeof a === "number");
  const options = rest.find((a) => a !== null && typeof a === "object");
  return {
    index,
    options: Array.isArray(options) ? { args: options } : ((options as FfprobeOptions) ?? {}),
    callback: callback as FfprobeCallback,
  };
}

export function ffprobe(input: string | Readable, callback: FfprobeCallback): void;
export function ffprobe(
  input: string | Readable,
  options: number | string[] | FfprobeOptions,
  callback: FfprobeCallback
): void;
export function ffprobe(
  input: string | Readable,
  index: number,
  options: string[],
  callback: FfprobeCallback
): void;
export function ffprobe(input: string | Readable, ...args: unknown[]): void {
  const { index, options, callback } = parseProbeArguments(args);
  toCallback(
    index
      ? Promise.reject(new FfloomError("Invalid input index", { code: "ERR_INVALID_ARG" }))
      : ffprobeAsync(input, options),
    callback
  );
}
