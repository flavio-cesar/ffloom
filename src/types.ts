import type { Readable, Writable } from "node:stream";

export type FfmpegInput = string | Readable;
export type FfmpegOutput = string | Writable;

export interface FfmpegLogger {
  error?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
  info?: (...args: unknown[]) => void;
  debug?: (...args: unknown[]) => void;
}

export interface FfmpegCommandOptions {
  /** First input, same as passing it to `ffmpeg(input)`. */
  source?: FfmpegInput;
  logger?: FfmpegLogger;
  /** Kill ffmpeg after this many seconds. */
  timeout?: number;
  /** How many output lines to keep for the "end" and "error" events. 0 keeps all. Default: 100. */
  stdoutLines?: number;
  cwd?: string;
  /** Process priority from -20 (highest) to 19 (lowest). */
  niceness?: number;
  /** Alias of `niceness`. */
  priority?: number;
  /** Binary used by this command only. */
  ffmpegPath?: string;
  /** Binary used by this command only. */
  ffprobePath?: string;
  /** Input duration in seconds, for progress percent when FFmpeg cannot tell it (streams). */
  inputDuration?: number;
  /**
   * Force the process to stop if `.kill("SIGTERM")` takes longer than this, in ms.
   * Default: 30000 on Windows, no limit on other systems.
   */
  killTimeout?: number;
}

export interface PipeOptions {
  /** Whether to end the writable when ffmpeg finishes. Default: true. */
  end?: boolean;
}

export interface RunAsyncOptions {
  signal?: AbortSignal;
}

export interface RunResult {
  stdout: string;
  stderr: string;
}

export interface FfprobeOptions {
  signal?: AbortSignal;
  timeout?: number;
  ffprobePath?: string;
  /** The ffmpeg in use. An ffprobe in the same folder is preferred to the one in the PATH. */
  ffmpegPath?: string;
  /** Extra ffprobe arguments. */
  args?: string[];
  cwd?: string;
}

export interface FilterSpecObject {
  filter: string;
  options?: string | number | Array<string | number> | Record<string, unknown>;
  inputs?: string | string[];
  outputs?: string | string[];
}

export type FilterSpec = string | FilterSpecObject;

export interface CodecData {
  format: string;
  audio: string;
  video: string;
  duration: string;
  audio_details: string[];
  video_details: string[];
}

export interface ProgressEvent {
  frames: number;
  currentFps: number;
  currentKbps: number;
  targetSize: number;
  timemark: string;
  percent?: number;
}

/** Missing numeric values are the string "N/A", as in fluent-ffmpeg. */
export interface FfprobeStream {
  // The keys depend on the codec and on the FFmpeg release.
  [key: string]: any;
  index: number;
  codec_name?: string;
  codec_long_name?: string;
  codec_type?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  sample_rate?: number;
  channels?: number;
  channel_layout?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  duration?: string;
  bit_rate?: string;
  nb_frames?: string;
  disposition?: Record<string, number>;
  tags?: Record<string, string | number>;
}

export interface FfprobeFormat {
  [key: string]: any;
  filename?: string;
  nb_streams?: number;
  nb_programs?: number;
  format_name?: string;
  format_long_name?: string;
  start_time?: number;
  duration?: number;
  size?: number;
  bit_rate?: number;
  probe_score?: number;
  tags?: Record<string, string | number>;
}

export interface FfprobeChapter {
  id?: number;
  time_base?: string;
  start?: number;
  start_time?: number | string;
  end?: number;
  end_time?: number | string;
  tags?: Record<string, string>;
  [key: string]: any;
}

export interface FfprobeData {
  streams: FfprobeStream[];
  format: FfprobeFormat;
  chapters: FfprobeChapter[];
}

export interface ScreenshotsConfig {
  /** Take this many screenshots, evenly spaced. Ignored when timemarks are given. */
  count?: number;
  /** Seconds, "[[hh:]mm:]ss[.xxx]" or a percentage of the duration ("50%"). */
  timemarks?: Array<number | string>;
  /** Alias of `timemarks`. */
  timestamps?: Array<number | string>;
  folder?: string;
  /** Tokens: %s, %w, %h, %r, %f, %b, %i, %000i. Default: "tn.png". */
  filename?: string;
  size?: string;
  /** Accepted for compatibility. fluent-ffmpeg 2.1.3 ignores it too. */
  fastSeek?: boolean;
}

export interface Filter {
  description: string;
  input: string;
  multipleInputs: boolean;
  output: string;
  multipleOutputs: boolean;
}

export interface Codec {
  type: string;
  description: string;
  canDecode: boolean;
  canEncode: boolean;
  intraFrameOnly?: boolean;
  isLossy?: boolean;
  isLossless?: boolean;
}

export interface Encoder {
  type: string;
  description: string;
  frameMT: boolean;
  sliceMT: boolean;
  experimental: boolean;
  drawHorizBand: boolean;
  directRendering: boolean;
}

export interface Format {
  description: string;
  canDemux: boolean;
  canMux: boolean;
}

export type Filters = Record<string, Filter>;
export type Codecs = Record<string, Codec>;
export type Encoders = Record<string, Encoder>;
export type Formats = Record<string, Format>;
