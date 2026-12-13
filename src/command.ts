import { EventEmitter } from "node:events";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PassThrough, type Readable, type Writable } from "node:stream";
import { buildProcessError, FfloomError, NotSupportedError } from "./errors.js";
import { normalizeFilters } from "./filters.js";
import { ffprobe as ffprobeCb, ffprobeAsync, type FfprobeCallback } from "./ffprobe.js";
import { CodecDataParser, parseProgressLine, timemarkToSeconds } from "./progress.js";
import { resolveFfmpegExecutable } from "./state.js";
import { buildSizeFilters, type SizeState } from "./videosize.js";
import type {
  FfmpegCommandOptions,
  FfmpegInput,
  FfmpegOutput,
  FfprobeData,
  FfprobeOptions,
  FilterSpec,
  RunAsyncOptions,
  ScreenshotsConfig,
} from "./types.js";

interface InputEntry {
  source: FfmpegInput;
  isStream: boolean;
  options: string[];
}

interface OutputEntry {
  target?: FfmpegOutput;
  isStream: boolean;
  options: string[];
  audioFilters: string[];
  videoFilters: string[];
  sizeState: SizeState;
  noVideo: boolean;
  noAudio: boolean;
}

function isReadable(val: unknown): val is Readable {
  return Boolean(val && typeof val === "object" && typeof (val as Readable).pipe === "function");
}

function isWritable(val: unknown): val is Writable {
  return Boolean(val && typeof val === "object" && typeof (val as Writable).write === "function");
}

function splitOptionArgs(opts: string | string[]): string[] {
  if (Array.isArray(opts)) {
    return opts.flatMap((o) => splitOptionArgs(o));
  }
  const trimmed = opts.trim();
  if (!trimmed) return [];
  // Keep single option token or split "-flag value" pairs safely without breaking quoted paths.
  const match = trimmed.match(/^(-\S+)\s+(.+)$/);
  if (match) {
    return [match[1], match[2]];
  }
  return [trimmed];
}

function normalizeBitrate(value: string | number): string {
  return typeof value === "number" ? `${value}k` : String(value);
}

/**
 * Fluent FFmpeg command builder & runner (v0.1 frozen matrix, ADRs 05-10).
 *
 * IMPORTANT (ADR-05):
 * - .run() and .save() ALWAYS return `this` (EventEmitter), never a Promise.
 * - FfmpegCommand is NEVER a thenable (no .then method).
 * - Use .runAsync() / .saveAsync() for Promise + AbortSignal workflows.
 */
export class FfmpegCommand extends EventEmitter {
  private readonly options: FfmpegCommandOptions;
  private inputs: InputEntry[] = [];
  private outputs: OutputEntry[] = [];
  private complexFilters: string[] = [];
  private complexMaps: string[] = [];
  private ffmpegProc: ChildProcess | null = null;
  private killed = false;
  private overrideFfmpegPath?: string;
  private overrideFfprobePath?: string;

  constructor(input?: FfmpegInput | FfmpegCommandOptions, options?: FfmpegCommandOptions) {
    super();
    if (
      input &&
      typeof input === "object" &&
      !isReadable(input)
    ) {
      this.options = { ...(input as FfmpegCommandOptions) };
    } else {
      this.options = { ...(options ?? {}) };
      if (input !== undefined) {
        this.input(input as FfmpegInput);
      }
    }
    this.overrideFfmpegPath = this.options.ffmpegPath;
    this.overrideFfprobePath = this.options.ffprobePath;
    this.ensureOutput();
  }

  private ensureInput(): InputEntry {
    if (this.inputs.length === 0) {
      throw new FfloomError("No input specified before calling an input option.");
    }
    return this.inputs[this.inputs.length - 1];
  }

  private ensureOutput(): OutputEntry {
    if (this.outputs.length === 0) {
      this.outputs.push({
        isStream: false,
        options: [],
        audioFilters: [],
        videoFilters: [],
        sizeState: {},
        noVideo: false,
        noAudio: false,
      });
    }
    return this.outputs[this.outputs.length - 1];
  }

  // --- Setup ---

  public setFfmpegPath(binPath: string): this {
    this.overrideFfmpegPath = binPath;
    return this;
  }

  public setFfprobePath(binPath: string): this {
    this.overrideFfprobePath = binPath;
    return this;
  }

  // --- Inputs ---

  public input(source: FfmpegInput): this {
    const stream = isReadable(source);
    if (stream && this.inputs.some((i) => i.isStream)) {
      throw new FfloomError(
        "Multiple readable stream inputs are not supported on a single stdin (pipe:0) in ffloom v0.1.",
        { code: "ERR_MULTIPLE_STREAM_INPUTS" }
      );
    }
    this.inputs.push({ source, isStream: stream, options: [] });
    return this;
  }

  public addInput(source: FfmpegInput): this {
    return this.input(source);
  }

  public inputFormat(format: string): this {
    this.ensureInput().options.push("-f", format);
    return this;
  }

  public inputFPS(fps: number): this {
    this.ensureInput().options.push("-r", String(fps));
    return this;
  }

  public seekInput(seek: string | number): this {
    this.ensureInput().options.push("-ss", String(seek));
    return this;
  }

  public loop(duration?: string | number): this {
    this.ensureInput().options.push("-loop", "1");
    if (duration !== undefined) {
      this.duration(duration);
    }
    return this;
  }

  public native(): this {
    this.ensureInput().options.push("-re");
    return this;
  }

  public inputOptions(...opts: Array<string | string[]>): this {
    const entry = this.ensureInput();
    for (const o of opts) {
      entry.options.push(...splitOptionArgs(o));
    }
    return this;
  }

  // --- Outputs ---

  public output(target: FfmpegOutput): this {
    const current = this.ensureOutput();
    if (current.target === undefined) {
      current.target = target;
      current.isStream = isWritable(target);
    } else {
      this.outputs.push({
        target,
        isStream: isWritable(target),
        options: [],
        audioFilters: [],
        videoFilters: [],
        sizeState: {},
        noVideo: false,
        noAudio: false,
      });
    }
    return this;
  }

  public addOutput(target: FfmpegOutput): this {
    return this.output(target);
  }

  public outputOptions(...opts: Array<string | string[]>): this {
    const out = this.ensureOutput();
    for (const o of opts) {
      out.options.push(...splitOptionArgs(o));
    }
    return this;
  }

  public format(fmt: string): this {
    this.ensureOutput().options.push("-f", fmt);
    return this;
  }

  public toFormat(fmt: string): this {
    return this.format(fmt);
  }

  public seek(seek: string | number): this {
    this.ensureOutput().options.push("-ss", String(seek));
    return this;
  }

  public duration(dur: string | number): this {
    this.ensureOutput().options.push("-t", String(dur));
    return this;
  }

  public map(spec: string): this {
    this.ensureOutput().options.push("-map", spec);
    return this;
  }

  // --- Video ---

  public videoCodec(codec: string): this {
    this.ensureOutput().options.push("-c:v", codec);
    return this;
  }

  public videoBitrate(bitrate: string | number, constant?: boolean): this {
    const br = normalizeBitrate(bitrate);
    const out = this.ensureOutput();
    out.options.push("-b:v", br);
    if (constant) {
      out.options.push("-maxrate", br, "-minrate", br, "-bufsize", "3M");
    }
    return this;
  }

  public fps(fps: number): this {
    this.ensureOutput().options.push("-r", String(fps));
    return this;
  }

  public size(size: string): this {
    this.ensureOutput().sizeState.size = size;
    return this;
  }

  public aspect(aspect: string | number): this {
    this.ensureOutput().sizeState.aspect = aspect;
    return this;
  }

  public autopad(pad: boolean | string = true, color?: string): this {
    const out = this.ensureOutput();
    if (typeof pad === "string") {
      out.sizeState.autopad = true;
      out.sizeState.padColor = pad;
    } else {
      out.sizeState.autopad = Boolean(pad);
      if (color) out.sizeState.padColor = color;
    }
    return this;
  }

  public videoFilters(filters: FilterSpec | FilterSpec[]): this {
    this.ensureOutput().videoFilters.push(...normalizeFilters(filters));
    return this;
  }

  public noVideo(): this {
    this.ensureOutput().noVideo = true;
    return this;
  }

  public frames(count: number): this {
    this.ensureOutput().options.push("-frames:v", String(count));
    return this;
  }

  // --- Audio ---

  public audioCodec(codec: string): this {
    this.ensureOutput().options.push("-c:a", codec);
    return this;
  }

  public audioBitrate(bitrate: string | number): this {
    this.ensureOutput().options.push("-b:a", normalizeBitrate(bitrate));
    return this;
  }

  public audioChannels(channels: number): this {
    this.ensureOutput().options.push("-ac", String(channels));
    return this;
  }

  public audioFrequency(freq: number): this {
    this.ensureOutput().options.push("-ar", String(freq));
    return this;
  }

  public audioFilters(filters: FilterSpec | FilterSpec[]): this {
    this.ensureOutput().audioFilters.push(...normalizeFilters(filters));
    return this;
  }

  public noAudio(): this {
    this.ensureOutput().noAudio = true;
    return this;
  }

  // --- Complex filters ---

  public complexFilter(
    filters: FilterSpec | FilterSpec[],
    map?: string | string[]
  ): this {
    this.complexFilters.push(...normalizeFilters(filters));
    if (map) {
      const maps = Array.isArray(map) ? map : [map];
      for (const m of maps) {
        const formatted = m.startsWith("[") && m.endsWith("]") ? m : `[${m}]`;
        this.complexMaps.push(formatted);
      }
    }
    return this;
  }

  // --- Explicitly out of v0.1 scope (frozen matrix) ---

  public flvmeta(): never {
    throw new NotSupportedError(
      "flvmeta()",
      "Flash video metadata injection is obsolete and removed in ffloom."
    );
  }

  public renice(): never {
    throw new NotSupportedError(
      "renice()",
      "OS process priority is non-portable (not available on Windows). Adjust process priority externally if needed."
    );
  }

  public preset(fnOrName: string | ((cmd: this) => void)): this {
    if (typeof fnOrName === "function") {
      fnOrName(this);
      return this;
    }
    throw new NotSupportedError(
      `preset("${fnOrName}")`,
      "String-based dynamic require presets break ESM and bundlers. Pass a configuration function instead: .preset((cmd) => cmd.videoCodec('libx264'))."
    );
  }

  public mergeToFile(): never {
    throw new NotSupportedError(
      "mergeToFile()",
      "Planned for v0.2. Use .complexFilter('concat=n=2:v=1:a=1') or FFmpeg concat demuxer with .inputOptions(['-f', 'concat', '-safe', '0'])."
    );
  }

  // --- Inspection & Cloning ---

  public clone(): FfmpegCommand {
    const copy = new FfmpegCommand({ ...this.options });
    copy.overrideFfmpegPath = this.overrideFfmpegPath;
    copy.overrideFfprobePath = this.overrideFfprobePath;
    copy.inputs = this.inputs.map((i) => ({
      source: i.source,
      isStream: i.isStream,
      options: [...i.options],
    }));
    copy.outputs = this.outputs.map((o) => ({
      target: o.target,
      isStream: o.isStream,
      options: [...o.options],
      audioFilters: [...o.audioFilters],
      videoFilters: [...o.videoFilters],
      sizeState: { ...o.sizeState },
      noVideo: o.noVideo,
      noAudio: o.noAudio,
    }));
    copy.complexFilters = [...this.complexFilters];
    copy.complexMaps = [...this.complexMaps];
    return copy;
  }

  public getArgs(): string[] {
    if (this.inputs.length === 0) {
      throw new FfloomError("No input specified.");
    }
    const validOutputs = this.outputs.filter((o) => o.target !== undefined);
    if (validOutputs.length === 0) {
      throw new FfloomError("No output specified.");
    }

    const args: string[] = [];

    for (const inp of this.inputs) {
      args.push(...inp.options, "-i", inp.isStream ? "pipe:0" : (inp.source as string));
    }

    if (this.complexFilters.length > 0) {
      args.push("-filter_complex", this.complexFilters.join(";"));
      for (const m of this.complexMaps) {
        args.push("-map", m);
      }
    }

    for (const out of validOutputs) {
      if (out.noVideo) {
        args.push("-vn");
      } else {
        const sizeFilters = buildSizeFilters(out.sizeState);
        const allVf = [...sizeFilters, ...out.videoFilters];
        if (allVf.length > 0) {
          args.push("-vf", allVf.join(","));
        }
      }

      if (out.noAudio) {
        args.push("-an");
      } else if (out.audioFilters.length > 0) {
        args.push("-af", out.audioFilters.join(","));
      }

      args.push(...out.options);

      if (out.isStream) {
        args.push("pipe:1");
      } else {
        args.push("-y", out.target as string);
      }
    }

    return args;
  }

  // --- Probing ---

  public ffprobe(callback: FfprobeCallback): void;
  public ffprobe(options: FfprobeOptions, callback: FfprobeCallback): void;
  public ffprobe(
    optionsOrCb: FfprobeOptions | FfprobeCallback,
    maybeCb?: FfprobeCallback
  ): void {
    const inp = this.ensureInput();
    const opts = typeof optionsOrCb === "function" ? {} : optionsOrCb;
    const cb = typeof optionsOrCb === "function" ? optionsOrCb : maybeCb!;
    ffprobeCb(
      inp.source,
      { ffprobePath: this.overrideFfprobePath, ...opts },
      cb
    );
  }

  public ffprobeAsync(options: FfprobeOptions = {}): Promise<FfprobeData> {
    const inp = this.ensureInput();
    return ffprobeAsync(inp.source, {
      ffprobePath: this.overrideFfprobePath,
      ...options,
    });
  }

  // --- Execution (ADR-05: .run()/.save() return `this`) ---

  public save(outputPath: string): this {
    return this.output(outputPath).run();
  }

  public saveToFile(outputPath: string): this {
    return this.save(outputPath);
  }

  public pipe(stream?: Writable, options?: { end?: boolean }): Writable {
    const target = stream ?? new PassThrough();
    this.output(target);
    this.run({ pipeEnd: options?.end });
    return target;
  }

  public writeToStream(stream: Writable, options?: { end?: boolean }): Writable {
    return this.pipe(stream, options);
  }

  public screenshots(config: ScreenshotsConfig, folder?: string): this {
    const outFolder = folder || config.folder || ".";
    const marks = config.timemarks || config.timestamps || (config.count ? [0] : [0]);
    const baseName = config.filename || "tn_%i.png";
    fs.mkdirSync(outFolder, { recursive: true });

    const filenames: string[] = [];
    const total = config.count ?? marks.length;

    const runNext = (idx: number) => {
      if (idx >= total) {
        this.emit("filenames", filenames);
        this.emit("end", null, null);
        return;
      }

      const mark = marks[Math.min(idx, marks.length - 1)] ?? 0;
      const sec = timemarkToSeconds(mark) ?? 0;
      const filename = baseName
        .replace(/%i/g, String(idx + 1))
        .replace(/%s/g, String(sec))
        .replace(/%b/g, "frame")
        .replace(/%f/g, "frame");
      const fullPath = path.join(outFolder, filename);
      filenames.push(filename);

      const sub = this.clone();
      sub.outputs = [];
      sub.ensureOutput();
      sub.seekInput(sec);
      if (config.size) sub.size(config.size);
      sub.frames(1).output(fullPath);

      sub
        .on("start", (cmdLine) => {
          if (idx === 0) this.emit("start", cmdLine);
        })
        .on("stderr", (line) => this.emit("stderr", line))
        .on("error", (err, stdout, stderr) => this.emit("error", err, stdout, stderr))
        .on("end", () => runNext(idx + 1))
        .run();
    };

    queueMicrotask(() => runNext(0));
    return this;
  }

  public takeScreenshots(config: ScreenshotsConfig, folder?: string): this {
    return this.screenshots(config, folder);
  }

  public run(internalOpts?: { pipeEnd?: boolean }): this {
    const args = this.getArgs();
    const bin = resolveFfmpegExecutable(this.overrideFfmpegPath);

    const streamInput = this.inputs.find((i) => i.isStream);
    const streamOutput = this.outputs.find((o) => o.isStream);

    const child = spawn(bin, args, {
      cwd: this.options.cwd,
      windowsHide: true,
      stdio: ["pipe", streamOutput ? "pipe" : "ignore", "pipe"],
    });

    this.ffmpegProc = child;
    this.killed = false;

    const commandLine = `${bin} ${args.join(" ")}`;
    this.emit("start", commandLine);

    if (streamInput && child.stdin) {
      child.stdin.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code !== "EPIPE" && err.code !== "ECONNRESET") {
          this.emit("error", new FfloomError(`stdin error: ${err.message}`, { cause: err }));
        }
      });
      (streamInput.source as Readable).pipe(child.stdin);
    }

    if (streamOutput && child.stdout) {
      const dest = streamOutput.target as Writable;
      dest.on("close", () => {
        if (this.ffmpegProc && this.ffmpegProc.exitCode === null) {
          this.kill("SIGKILL");
        }
      });
      child.stdout.pipe(dest, { end: internalOpts?.pipeEnd ?? true });
    }

    const codecParser = new CodecDataParser();
    const stderrLines: string[] = [];
    const maxStderr = this.options.stdoutLines ?? 200;
    let stderrRemainder = "";
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

    if (this.options.timeout && this.options.timeout > 0) {
      timeoutHandle = setTimeout(() => {
        this.kill("SIGKILL");
      }, this.options.timeout * 1000);
    }

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrRemainder += chunk.toString("utf8");
      const parts = stderrRemainder.split(/\r\n|\n|\r/);
      stderrRemainder = parts.pop() ?? "";

      for (const rawLine of parts) {
        const line = rawLine.trimEnd();
        if (!line) continue;

        stderrLines.push(line);
        if (maxStderr > 0 && stderrLines.length > maxStderr) {
          stderrLines.shift();
        }
        this.emit("stderr", line);

        const codec = codecParser.feed(line);
        if (codec) {
          this.emit("codecData", codec);
        }

        const totalDur = this.options.inputDuration ?? codecParser.durationSeconds;
        const progress = parseProgressLine(line, totalDur);
        if (progress) {
          this.emit("progress", progress);
        }
      }
    });

    child.on("error", (err) => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      this.ffmpegProc = null;
      this.emit(
        "error",
        new FfloomError(`Cannot spawn ffmpeg ("${bin}"): ${err.message}`, {
          code: "ERR_FFMPEG_SPAWN",
          cause: err,
        }),
        "",
        stderrLines.join("\n")
      );
    });

    child.on("close", (code, signal) => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      this.ffmpegProc = null;
      if (stderrRemainder.trim()) {
        stderrLines.push(stderrRemainder.trim());
      }
      const stderrText = stderrLines.join("\n");

      if (code === 0 && !this.killed) {
        this.emit("end", "", stderrText);
      } else {
        this.emit("error", buildProcessError(code, signal, stderrText), "", stderrText);
      }
    });

    return this;
  }

  /**
   * Graceful process termination (ADR-09): sends 'q\n' to stdin when possible,
   * then escalates to signal/SIGKILL so no zombie FFmpeg process remains.
   */
  public kill(signal: NodeJS.Signals = "SIGKILL"): this {
    if (!this.ffmpegProc) {
      return this;
    }
    this.killed = true;
    const proc = this.ffmpegProc;
    const hasStreamInput = this.inputs.some((i) => i.isStream);

    if (signal === "SIGTERM" && !hasStreamInput && proc.stdin && !proc.stdin.destroyed) {
      try {
        proc.stdin.write("q\n");
      } catch {
        // Ignore broken pipe.
      }
      const grace = this.options.killTimeout ?? 3000;
      const timer = setTimeout(() => {
        if (proc.exitCode === null) {
          try {
            proc.kill("SIGKILL");
          } catch {
            // Already exited.
          }
        }
      }, grace);
      proc.once("exit", () => clearTimeout(timer));
      return this;
    }

    try {
      proc.kill(signal);
    } catch {
      // Already exited.
    }
    return this;
  }

  // --- Promise API (explicit methods, ADR-05) ---

  public runAsync(opts: RunAsyncOptions = {}): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      if (opts.signal?.aborted) {
        reject(
          new FfloomError("ffmpeg command aborted before start", {
            code: "ABORT_ERR",
            cause: opts.signal.reason,
          })
        );
        return;
      }

      const onAbort = () => {
        this.kill("SIGKILL");
      };

      const cleanup = () => {
        if (opts.signal) {
          opts.signal.removeEventListener("abort", onAbort);
        }
      };

      if (opts.signal) {
        opts.signal.addEventListener("abort", onAbort, { once: true });
      }

      this.once("end", (stdout: string, stderr: string) => {
        cleanup();
        resolve({ stdout: stdout ?? "", stderr: stderr ?? "" });
      });

      this.once("error", (err: Error) => {
        cleanup();
        if (opts.signal?.aborted) {
          reject(
            new FfloomError("ffmpeg command aborted", {
              code: "ABORT_ERR",
              cause: opts.signal.reason,
            })
          );
          return;
        }
        reject(err);
      });

      this.run();
    });
  }

  public saveAsync(
    outputPath: string,
    opts: RunAsyncOptions = {}
  ): Promise<{ stdout: string; stderr: string }> {
    return this.output(outputPath).runAsync(opts);
  }
}
