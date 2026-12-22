import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import { PassThrough, type Readable, type Writable } from "node:stream";
import { applyAliases, type AliasMethods } from "./aliases.js";
import { getCodecs, getEncoders, getFilters, getFormats } from "./capabilities.js";
import { forceKill, ignore, ignoreLateErrors, onClosed } from "./child.js";
import { exitError, FfloomError, killedError, NotSupportedError } from "./errors.js";
import { ffprobeAsync, parseProbeArguments, toCallback, type FfprobeCallback } from "./ffprobe.js";
import { mapArgument, normalizeFilters } from "./filters.js";
import { LineRing } from "./lines.js";
import { CodecDataParser, parseProgressLine } from "./progress.js";
import { prepareScreenshots, readConfig } from "./screenshots.js";
import { resolveFfmpegExecutable, setFfmpegPath, setFfprobePath } from "./state.js";
import type {
  CodecData,
  Codecs,
  Encoders,
  FfmpegCommandOptions,
  FfmpegInput,
  FfmpegLogger,
  FfmpegOutput,
  FfprobeData,
  FfprobeOptions,
  Filters,
  FilterSpec,
  Formats,
  PipeOptions,
  ProgressEvent,
  RunAsyncOptions,
  RunResult,
  ScreenshotsConfig,
} from "./types.js";
import { buildSizeFilters, parseAspect, type SizeState } from "./videosize.js";

interface InputEntry {
  source: FfmpegInput;
  options: string[];
}

interface OutputEntry {
  target?: FfmpegOutput;
  pipeOptions: PipeOptions;
  audio: string[];
  audioFilters: string[];
  video: string[];
  videoFilters: string[];
  size: SizeState;
  options: string[];
}

/** One call to .run(). */
interface Job {
  proc?: ChildProcess;
  /** Why we stopped the process. It is reported once the process is gone. */
  failure?: FfloomError;
  /** Signal requested with .kill(). */
  signal?: NodeJS.Signals;
  finished: boolean;
  cleanup: Array<() => void>;
  onDone?: (err: Error | null, result: RunResult) => void;
}

/** Signals that pause or resume ffmpeg instead of ending it. */
const NON_FATAL_SIGNALS = new Set(["SIGSTOP", "SIGTSTP", "SIGCONT", "SIGUSR1", "SIGUSR2"]);

const invalid = (message: string) => new FfloomError(message, { code: "ERR_INVALID_ARG" });
/** Longest wait that setTimeout() accepts. */
const MAX_DELAY = 2 ** 31 - 1;
const isObject = (value: unknown): value is object => value !== null && typeof value === "object";

function newOutput(): OutputEntry {
  return {
    pipeOptions: {},
    audio: [],
    audioFilters: [],
    video: [],
    videoFilters: [],
    size: {},
    options: [],
  };
}

/**
 * fluent-ffmpeg's option rules: with a single argument (a string or an array), "-flag value"
 * is split in two. With several arguments, each one is passed exactly as given.
 */
function optionList(args: unknown[]): string[] {
  if (args.length !== 1) return args.flat().map(String);
  return [args[0]].flat().flatMap((option) => {
    const pair = String(option).match(/^(-\S+)\s+(.*\S)\s*$/s);
    return pair ? [pair[1], pair[2]] : [String(option)];
  });
}

/** 192, "192" and "192k" all mean 192 kbit/s. "1.5M" stays as written. */
function bitrateValue(bitrate: string | number): string {
  return /^\d+(\.\d+)?$/.test(String(bitrate)) ? `${bitrate}k` : String(bitrate);
}

/** A name such as "-out.mp4" would be read as an option. "-" alone means standard output. */
function outputPath(target: string): string {
  return /^-./.test(target) ? `./${target}` : target;
}

// Typed listeners, plus the fluent-ffmpeg aliases (withVideoCodec, addOption...).
export interface FfmpegCommand extends AliasMethods<FfmpegCommand> {
  on(event: "start", listener: (commandLine: string) => void): this;
  on(event: "progress", listener: (progress: ProgressEvent) => void): this;
  on(event: "stderr", listener: (line: string) => void): this;
  on(event: "codecData", listener: (...inputs: CodecData[]) => void): this;
  on(
    event: "error",
    listener: (err: Error, stdout: string | null, stderr: string | null) => void
  ): this;
  on(event: "filenames", listener: (filenames: string[]) => void): this;
  on(event: "end", listener: (stdout: string | null, stderr: string | null) => void): this;
  on(event: string | symbol, listener: (...args: any[]) => void): this;
}

/**
 * Fluent FFmpeg command builder and runner, API-compatible with fluent-ffmpeg.
 *
 * `.run()` and `.save()` return the command, never a promise, and the command is never a
 * thenable. Use `.runAsync()` or `.saveAsync()` for promises.
 */
export class FfmpegCommand extends EventEmitter {
  public readonly options: FfmpegCommandOptions;
  public logger: Required<FfmpegLogger>;
  /** The running ffmpeg process, if any. */
  public ffmpegProc?: ChildProcess;

  private inputs: InputEntry[] = [];
  private outputs: OutputEntry[] = [newOutput()];
  private complex: string[] = [];
  private currentJob?: Job;

  constructor(input?: FfmpegInput | FfmpegCommandOptions, options?: FfmpegCommandOptions) {
    super();
    if (ArrayBuffer.isView(input) || Array.isArray(input)) {
      throw invalid("Invalid input: pass a file name or a readable stream, not a buffer or a list");
    }
    const inputIsOptions = isObject(input) && !("readable" in input);
    this.options = { ...(inputIsOptions ? (input as FfmpegCommandOptions) : options) };
    const { logger } = this.options;
    this.logger = {
      debug: (...args) => (logger?.debug ?? ignore)(...args),
      info: (...args) => (logger?.info ?? ignore)(...args),
      warn: (...args) => (logger?.warn ?? ignore)(...args),
      error: (...args) => (logger?.error ?? ignore)(...args),
    };
    const source = inputIsOptions ? this.options.source : (input ?? this.options.source);
    if (source) this.input(source as FfmpegInput);
  }

  private get lastInput(): InputEntry {
    const last = this.inputs[this.inputs.length - 1];
    if (!last) throw invalid("No input specified");
    return last;
  }

  private get lastOutput(): OutputEntry {
    return this.outputs[this.outputs.length - 1];
  }

  private addInputOptions_(...options: Array<string | number>): this {
    this.lastInput.options.push(...options.map(String));
    return this;
  }

  private addTo(
    list: "audio" | "video" | "options",
    ...options: Array<string | number>
  ): this {
    this.lastOutput[list].push(...options.map(String));
    return this;
  }

  // --- Setup ---

  /** Like fluent-ffmpeg, this also becomes the default for commands without their own path. */
  public setFfmpegPath(binPath: string): this {
    this.options.ffmpegPath = binPath;
    setFfmpegPath(binPath);
    return this;
  }

  /** Like fluent-ffmpeg, this also becomes the default for commands without their own path. */
  public setFfprobePath(binPath: string): this {
    this.options.ffprobePath = binPath;
    setFfprobePath(binPath);
    return this;
  }

  // --- Inputs ---

  public input(source: FfmpegInput): this {
    if (typeof source !== "string") {
      if (!isObject(source) || !(source as Readable).readable) throw invalid("Invalid input");
      if (this.inputs.some((i) => typeof i.source !== "string")) {
        throw new FfloomError("Only one input stream is supported", {
          code: "ERR_MULTIPLE_STREAM_INPUTS",
        });
      }
      source.pause();
    }
    this.inputs.push({ source, options: [] });
    return this;
  }

  public inputFormat(format: string): this {
    return this.addInputOptions_("-f", format);
  }

  public inputFPS(fps: number): this {
    return this.addInputOptions_("-r", fps);
  }

  public native(): this {
    return this.addInputOptions_("-re");
  }

  public seekInput(seek: string | number): this {
    return this.addInputOptions_("-ss", seek);
  }

  public loop(duration?: string | number): this {
    this.addInputOptions_("-loop", 1);
    return duration === undefined ? this : this.duration(duration);
  }

  public inputOptions(options: string | string[]): this;
  public inputOptions(...options: Array<string | number>): this;
  public inputOptions(...options: unknown[]): this {
    return this.addInputOptions_(...optionList(options));
  }

  // --- Outputs ---

  public output(target: FfmpegOutput, pipeOptions: PipeOptions = {}): this {
    const isStream = isObject(target);
    if (!target || (isStream && !(target as Writable).writable)) throw invalid("Invalid output");
    if (isStream && this.outputs.some((o) => isObject(o.target))) {
      throw invalid("Only one output stream is supported");
    }
    if (this.lastOutput.target !== undefined) this.outputs.push(newOutput());
    this.lastOutput.target = target;
    this.lastOutput.pipeOptions = pipeOptions ?? {};
    return this;
  }

  public outputOptions(options: string | string[]): this;
  public outputOptions(...options: Array<string | number>): this;
  public outputOptions(...options: unknown[]): this {
    return this.addTo("options", ...optionList(options));
  }

  public format(format: string): this {
    return this.addTo("options", "-f", format);
  }

  public seek(seek: string | number): this {
    return this.addTo("options", "-ss", seek);
  }

  public duration(duration: string | number): this {
    return this.addTo("options", "-t", duration);
  }

  public map(spec: string): this {
    return this.addTo("options", "-map", mapArgument(spec));
  }

  // --- Video ---

  public noVideo(): this {
    this.lastOutput.video = ["-vn"];
    this.lastOutput.videoFilters = [];
    return this;
  }

  public videoCodec(codec: string): this {
    return this.addTo("video", "-c:v", codec);
  }

  public videoBitrate(bitrate: string | number, constant?: boolean): this {
    const rate = bitrateValue(bitrate);
    this.addTo("video", "-b:v", rate);
    return constant
      ? this.addTo("video", "-maxrate", rate, "-minrate", rate, "-bufsize", "3M")
      : this;
  }

  public videoFilters(filters: FilterSpec | FilterSpec[]): this;
  public videoFilters(...filters: FilterSpec[]): this;
  public videoFilters(...filters: Array<FilterSpec | FilterSpec[]>): this {
    this.lastOutput.videoFilters.push(...normalizeFilters(filters.flat()));
    return this;
  }

  public fps(fps: number): this {
    return this.addTo("video", "-r", fps);
  }

  public frames(count: number): this {
    return this.addTo("video", "-frames:v", count);
  }

  public size(size: string): this {
    return this.changeSize({ size });
  }

  public aspect(aspect: string | number): this {
    return this.changeSize({ aspect: parseAspect(aspect) });
  }

  public autopad(color: string): this;
  public autopad(pad?: boolean, color?: string): this;
  public autopad(pad: boolean | string = true, color?: string): this {
    return this.changeSize({
      pad: typeof pad === "string" ? pad : pad && (color || "black"),
    });
  }

  private changeSize(change: SizeState): this {
    const size = { ...this.lastOutput.size, ...change };
    buildSizeFilters(size); // Throws here, at the call that is wrong.
    this.lastOutput.size = size;
    return this;
  }

  public keepDAR(): this {
    return this.videoFilters([
      { filter: "scale", options: { w: "if(gt(sar,1),iw*sar,iw)", h: "if(lt(sar,1),ih/sar,ih)" } },
      { filter: "setsar", options: "1" },
    ]);
  }

  // --- Audio ---

  public noAudio(): this {
    this.lastOutput.audio = ["-an"];
    this.lastOutput.audioFilters = [];
    return this;
  }

  public audioCodec(codec: string): this {
    return this.addTo("audio", "-c:a", codec);
  }

  public audioBitrate(bitrate: string | number): this {
    return this.addTo("audio", "-b:a", bitrateValue(bitrate));
  }

  public audioChannels(channels: number): this {
    return this.addTo("audio", "-ac", channels);
  }

  public audioFrequency(freq: number): this {
    return this.addTo("audio", "-ar", freq);
  }

  public audioQuality(quality: number): this {
    return this.addTo("audio", "-q:a", quality);
  }

  public audioFilters(filters: FilterSpec | FilterSpec[]): this;
  public audioFilters(...filters: FilterSpec[]): this;
  public audioFilters(...filters: Array<FilterSpec | FilterSpec[]>): this {
    this.lastOutput.audioFilters.push(...normalizeFilters(filters.flat()));
    return this;
  }

  // --- Filter graphs and presets ---

  /** Calling it again replaces the previous graph, as in fluent-ffmpeg. */
  public complexFilter(filters: FilterSpec | FilterSpec[], map?: string | string[]): this {
    this.complex = ["-filter_complex", normalizeFilters(filters).join(";")];
    for (const spec of map ? [map].flat() : []) {
      this.complex.push("-map", mapArgument(spec));
    }
    return this;
  }

  public preset(preset: string | ((command: this) => void)): this {
    if (typeof preset !== "function") {
      throw new NotSupportedError(
        `preset("${preset}")`,
        "Loading preset files by name breaks ESM and bundlers. Pass a function: .preset((command) => command.videoCodec('libx264'))."
      );
    }
    preset(this);
    return this;
  }

  // --- Not supported ---

  public flvmeta(): never {
    throw new NotSupportedError(
      "flvmeta()",
      "It needs the discontinued flvtool2 or flvmeta programs. Run them on the file after the \"end\" event."
    );
  }

  public setFlvtoolPath(_binPath?: string): never {
    throw new NotSupportedError("setFlvtoolPath()", "It only served flvmeta(), which was removed.");
  }

  // --- Inspection ---

  /**
   * Copy the inputs and options. As in fluent-ffmpeg, outputs that already have a target
   * are not copied, so the copy starts with a blank output.
   */
  public clone(): FfmpegCommand {
    const copy = new FfmpegCommand({ ...this.options, source: undefined });
    copy.inputs = this.inputs.map((i) => ({ ...i, options: [...i.options] }));
    copy.complex = [...this.complex];
    const [first] = this.outputs;
    if (first.target === undefined) {
      copy.outputs = [
        {
          pipeOptions: { ...first.pipeOptions },
          audio: [...first.audio],
          audioFilters: [...first.audioFilters],
          video: [...first.video],
          videoFilters: [...first.videoFilters],
          size: { ...first.size },
          options: [...first.options],
        },
      ];
    }
    return copy;
  }

  /** The arguments ffmpeg will receive. */
  public getArgs(): string[] {
    const isFile = (o: OutputEntry) =>
      typeof o.target === "string" && (!/^[a-z]{2,}:/i.test(o.target) || /^file:/i.test(o.target));

    return [
      ...this.inputs.flatMap((i) => [
        ...i.options,
        "-i",
        typeof i.source === "string" ? i.source : "pipe:0",
      ]),
      ...(this.outputs.some(isFile) ? ["-y"] : []),
      ...this.complex,
      ...this.outputs.flatMap((o) => {
        const videoFilters = [...o.videoFilters, ...normalizeFilters(buildSizeFilters(o.size))];
        return [
          ...o.audio,
          ...(o.audioFilters.length ? ["-af", o.audioFilters.join(",")] : []),
          ...o.video,
          ...(videoFilters.length ? ["-vf", videoFilters.join(",")] : []),
          ...o.options,
          ...(o.target === undefined
            ? []
            : [typeof o.target === "string" ? outputPath(o.target) : "pipe:1"]),
        ];
      }),
    ];
  }

  // --- Probing and capabilities ---

  public ffprobe(callback: FfprobeCallback): void;
  public ffprobe(options: number | string[] | FfprobeOptions, callback: FfprobeCallback): void;
  public ffprobe(index: number, options: string[], callback: FfprobeCallback): void;
  public ffprobe(...args: unknown[]): void {
    const { index, options, callback } = parseProbeArguments(args);
    toCallback(this.probe(options, index), callback);
  }

  public ffprobeAsync(options: FfprobeOptions = {}): Promise<FfprobeData> {
    return this.probe(options);
  }

  private async probe(options: FfprobeOptions, index = this.inputs.length - 1) {
    const input = this.inputs[index];
    if (!input) throw invalid(this.inputs.length ? "Invalid input index" : "No input specified");
    const { ffprobePath, ffmpegPath, cwd } = this.options;
    return ffprobeAsync(input.source, { ffprobePath, ffmpegPath, cwd, ...options });
  }

  public getAvailableFilters(callback: (err: any, filters: Filters) => void): void {
    toCallback(getFilters(this.options.ffmpegPath), callback);
  }

  public getAvailableCodecs(callback: (err: any, codecs: Codecs) => void): void {
    toCallback(getCodecs(this.options.ffmpegPath), callback);
  }

  public getAvailableEncoders(callback: (err: any, encoders: Encoders) => void): void {
    toCallback(getEncoders(this.options.ffmpegPath), callback);
  }

  public getAvailableFormats(callback: (err: any, formats: Formats) => void): void {
    toCallback(getFormats(this.options.ffmpegPath), callback);
  }

  // --- Recipes ---

  public save(outputFile: string): this {
    return this.output(outputFile).run();
  }

  public pipe(options?: PipeOptions): PassThrough;
  public pipe<T extends Writable>(stream: T, options?: PipeOptions): T;
  public pipe(stream?: Writable | PipeOptions, options?: PipeOptions): Writable {
    if (stream && !("writable" in stream)) {
      options = stream as PipeOptions;
      stream = undefined;
    }
    const target = (stream as Writable | undefined) ?? new PassThrough();
    this.output(target, options).run();
    return target;
  }

  public screenshots(config?: ScreenshotsConfig | number, folder?: string): this {
    const { source } = this.lastInput;
    const settings = readConfig(config, folder);
    prepareScreenshots(this, source, settings).then(
      ({ filenames, apply }) =>
        setImmediate(() => {
          this.emit("filenames", filenames);
          apply();
          this.run();
        }),
      (err) => setImmediate(() => this.emit("error", err, null, null))
    );
    return this;
  }

  /** Join every input, one after the other, with the concat filter. */
  public mergeToFile(target: FfmpegOutput, options?: PipeOptions | string): this {
    const index = this.inputs.findIndex((i) => typeof i.source === "string");
    this.probe({}, index).then(
      ({ streams }) =>
        setImmediate(() => {
          const has = (type: string) => (streams.some((s) => s.codec_type === type) ? 1 : 0);
          this.output(target, isObject(options) ? options : {})
            .complexFilter({
              filter: "concat",
              options: { n: this.inputs.length, v: has("video"), a: has("audio") },
            })
            .run();
        }),
      (err) => setImmediate(() => this.emit("error", err, null, null))
    );
    return this;
  }

  // --- Execution ---

  public run(): this {
    this.start();
    return this;
  }

  public runAsync({ signal }: RunAsyncOptions = {}): Promise<RunResult> {
    return new Promise((resolve, reject) => {
      const aborted = () =>
        new FfloomError("ffmpeg was aborted", { code: "ABORT_ERR", cause: signal?.reason });
      if (signal?.aborted) return reject(aborted());

      const job = this.start((err, result) => {
        signal?.removeEventListener("abort", onAbort);
        if (err) reject(err);
        else resolve(result);
      });
      const onAbort = () => this.stop(job, aborted());
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  /** Resolves when ffmpeg finished. Unlike .save(), a failure rejects the promise. */
  public async saveAsync(outputFile: string, options?: RunAsyncOptions): Promise<RunResult> {
    return this.output(outputFile).runAsync(options);
  }

  /**
   * Stop the running ffmpeg. The default SIGKILL ends it at once and can leave a truncated
   * file. SIGTERM and SIGINT ask it to stop and close the file properly. Before the first
   * "progress" event there may be nothing to close yet, and the file can be empty. It can take
   * as long as it needs, or up to the `killTimeout` option, which is 30 seconds on Windows. The
   * command then emits "error" with "ffmpeg was killed with signal ...".
   */
  public kill(name: NodeJS.Signals | (string & {}) = "SIGKILL"): this {
    const signal = name as NodeJS.Signals;
    const job = this.currentJob;
    if (!job || job.finished) {
      this.logger.warn("No running ffmpeg process, cannot send signal");
      return this;
    }
    if (NON_FATAL_SIGNALS.has(signal)) {
      job.proc?.kill(signal);
      return this;
    }
    job.signal = signal;
    if (!job.proc) return this; // Not spawned yet: start() will see the signal.

    if (signal === "SIGKILL") {
      forceKill(job.proc);
      return this;
    }
    if (!this.askToStop(job.proc, signal)) {
      forceKill(job.proc);
      return this;
    }

    // On Windows, an ffmpeg that waits for the network does not notice the request.
    const limit = this.options.killTimeout ?? (process.platform === "win32" ? 30_000 : Infinity);
    if (limit !== Infinity) {
      const timer = setTimeout(() => job.proc && forceKill(job.proc), Math.min(limit, MAX_DELAY));
      job.cleanup.push(() => clearTimeout(timer));
    }
    return this;
  }

  /** False when there is no clean way to stop this ffmpeg. */
  private askToStop(proc: ChildProcess, signal: NodeJS.Signals): boolean {
    const input = this.inputs.find((i) => typeof i.source !== "string")?.source as
      | Readable
      | undefined;
    if (input) {
      // While it waits for more data, ffmpeg does not notice signals either.
      input.unpipe(proc.stdin!);
      proc.stdin!.end();
    }
    if (process.platform !== "win32") return proc.kill(signal);
    // Windows has no signals: Node would terminate the process. Typing "q" is the clean way.
    if (input) return true;
    if (this.getArgs().includes("-nostdin")) return false;
    proc.stdin!.write("q\n");
    return true;
  }

  /** Change the process priority, from -20 (highest) to 19 (lowest). Works on Windows too. */
  public renice(niceness = 0): this {
    this.options.niceness = niceness;
    this.applyNiceness();
    return this;
  }

  private applyNiceness(): void {
    const niceness = this.options.niceness ?? this.options.priority;
    const pid = this.ffmpegProc?.pid;
    if (niceness === undefined || !pid) return;
    try {
      os.setPriority(pid, Math.min(19, Math.max(-20, Math.round(niceness))));
    } catch (err) {
      this.logger.warn(`could not renice process ${pid}: ${(err as Error).message}`);
    }
  }

  private stop(job: Job, reason: FfloomError): void {
    if (job.finished) return;
    job.failure ??= reason;
    if (job.proc) forceKill(job.proc);
  }

  /** Report the result exactly once. */
  private finish(job: Job, err: Error | null, stdout = "", stderr = ""): void {
    if (job.finished) return;
    job.finished = true;
    for (const undo of job.cleanup) undo();
    if (this.currentJob === job) {
      this.currentJob = undefined;
      this.ffmpegProc = undefined;
    }
    try {
      if (!err) this.emit("end", stdout, stderr);
      // An "error" event without listeners throws. With runAsync() the promise reports it.
      else if (!job.onDone || this.listenerCount("error")) this.emit("error", err, stdout, stderr);
    } finally {
      job.onDone?.(err, { stdout, stderr });
    }
  }

  private start(onDone?: Job["onDone"]): Job {
    if (!this.outputs.some((o) => o.target !== undefined)) throw invalid("No output specified");

    const job: Job = { finished: false, cleanup: [], onDone };
    this.currentJob = job;
    this.watchInputStream(job);
    // As in fluent-ffmpeg, nothing is emitted before the caller can attach its listeners.
    setImmediate(() => {
      const failure = job.failure ?? (job.signal && killedError(job.signal, ""));
      if (failure) return this.finish(job, failure);
      try {
        this.spawnFfmpeg(job);
      } catch (err) {
        this.stop(job, err as FfloomError);
        this.finish(job, err as Error);
      }
    });
    return job;
  }

  private spawnFfmpeg(job: Job): void {
    const args = this.getArgs();
    const bin = resolveFfmpegExecutable(this.options.ffmpegPath);
    const { cwd, timeout, stdoutLines = 100 } = this.options;

    const proc = spawn(bin, args, { cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    job.proc = proc;
    this.ffmpegProc = proc;
    this.applyNiceness();

    const codecData = new CodecDataParser();
    const stdout = new LineRing(stdoutLines);
    const stderr = new LineRing(stdoutLines, (line) => {
      this.emit("stderr", line);
      const inputs = codecData.feed(line);
      if (inputs) this.emit("codecData", ...inputs);
      const total = this.options.inputDuration ?? codecData.durationSeconds;
      const progress = parseProgressLine(line, total);
      if (progress) this.emit("progress", progress);
    });

    proc.on("spawn", () => this.emit("start", `ffmpeg ${args.join(" ")}`));
    proc.stderr.setEncoding("utf8").on("data", (chunk: string) => stderr.append(chunk));

    // ffmpeg may close stdin early, and callers may write "q" to it after it is gone.
    proc.stdin.on("error", ignore);
    const input = this.inputs.find((i) => typeof i.source !== "string")?.source as
      | Readable
      | undefined;
    input?.pipe(proc.stdin);

    const output = this.outputs.find((o) => isObject(o.target));
    if (output) this.pipeOutput(job, proc, output);
    else proc.stdout.setEncoding("utf8").on("data", (chunk: string) => stdout.append(chunk));

    if (timeout) {
      const timer = setTimeout(
        () =>
          this.stop(
            job,
            new FfloomError(`process ran into a timeout (${timeout}s)`, {
              code: "ERR_FFMPEG_TIMEOUT",
            })
          ),
        timeout * 1000
      );
      job.cleanup.push(() => clearTimeout(timer));
    }

    proc.on("error", (cause) => {
      if (proc.pid !== undefined) return; // A failed kill(), not a failed start.
      const missingFolder = cwd !== undefined && !fs.existsSync(cwd);
      const message = missingFolder
        ? `Cannot start ffmpeg: the folder in the "cwd" option does not exist: ${cwd}`
        : `Cannot find ffmpeg ("${bin}"): ${cause.message}`;
      this.finish(job, new FfloomError(message, { code: "ERR_FFMPEG_SPAWN", cause }));
    });

    onClosed(
      proc,
      () => Boolean(job.failure ?? job.signal),
      (code, signal) => {
        stdout.close();
        stderr.close();
        const log = stderr.toString();
        const killed = job.signal ?? signal;
        const err =
          job.failure ??
          (killed ? killedError(killed, log) : code === 0 ? null : exitError(code, log));
        this.finish(job, err, stdout.toString(), log);
      }
    );
  }

  /** A readable that fails or is destroyed must end the job, or ffmpeg would wait forever. */
  private watchInputStream(job: Job): void {
    const source = this.inputs.find((i) => typeof i.source !== "string")?.source as
      | Readable
      | undefined;
    if (!source) return;

    const fail = (message: string, cause?: Error) => {
      const err = new FfloomError(`Input stream error: ${message}`, {
        code: "ERR_INPUT_STREAM",
        cause,
      });
      err.inputStreamError = cause;
      this.stop(job, err);
    };
    const onError = (err: Error) => fail(err.message, err);
    const onClose = () => {
      if (source.readableEnded === false) fail("the stream was closed before it ended");
    };

    if (source.readableEnded || source.destroyed) {
      fail("the stream was already consumed or destroyed", source.errored ?? undefined);
    }
    source.on("error", onError);
    source.on("close", onClose);
    job.cleanup.push(() => {
      ignoreLateErrors(source);
      source.off("error", onError);
      source.off("close", onClose);
      if (job.proc?.stdin) source.unpipe(job.proc.stdin);
    });
  }

  private pipeOutput(job: Job, proc: ChildProcess, output: OutputEntry): void {
    const target = output.target as Writable;
    const stdout = proc.stdout!;
    const fail = (message: string, cause?: Error) => {
      const err = new FfloomError(message, { code: "ERR_OUTPUT_STREAM", cause });
      err.outputStreamError = cause;
      this.stop(job, err);
    };
    const onError = (err: Error) => fail(`Output stream error: ${err.message}`, err);
    // The target closes normally after ffmpeg's output ended. Before that, the reader left.
    const onClose = () => {
      if (!stdout.readableEnded) fail("Output stream closed");
    };

    target.on("error", onError);
    target.on("close", onClose);
    job.cleanup.push(() => {
      ignoreLateErrors(target);
      target.off("error", onError);
      target.off("close", onClose);
    });
    if (target.destroyed) return onClose();
    stdout.pipe(target, output.pipeOptions);
  }
}

applyAliases(FfmpegCommand.prototype);
