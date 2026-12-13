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
  logger?: FfmpegLogger;
  timeout?: number;
  stdoutLines?: number;
  cwd?: string;
  ffmpegPath?: string;
  ffprobePath?: string;
  /** Optional known input duration in seconds for progress percent on streams. */
  inputDuration?: number;
  /** Graceful kill timeout in ms after sending 'q' to stdin. Default: 3000. */
  killTimeout?: number;
}

export interface RunAsyncOptions {
  signal?: AbortSignal;
}

export interface FfprobeOptions {
  signal?: AbortSignal;
  timeout?: number;
  ffprobePath?: string;
  args?: string[];
}

export interface FilterSpecObject {
  filter: string;
  options?: string | number | Record<string, string | number | boolean> | Array<string | number>;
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

export interface FfprobeStream {
  index: number;
  codec_name?: string;
  codec_long_name?: string;
  codec_type?: string;
  width?: number;
  height?: number;
  coded_width?: number;
  coded_height?: number;
  sample_rate?: number | string;
  channels?: number;
  channel_layout?: string;
  duration?: number | string;
  bit_rate?: number | string;
  nb_frames?: number | string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  tags?: Record<string, string>;
  [key: string]: unknown;
}

export interface FfprobeFormat {
  filename?: string;
  nb_streams?: number;
  nb_programs?: number;
  format_name?: string;
  format_long_name?: string;
  start_time?: number | string;
  duration?: number | string;
  size?: number | string;
  bit_rate?: number | string;
  probe_score?: number;
  tags?: Record<string, string>;
  [key: string]: unknown;
}

export interface FfprobeChapter {
  id?: number;
  time_base?: string;
  start?: number;
  start_time?: number | string;
  end?: number;
  end_time?: number | string;
  tags?: Record<string, string>;
  [key: string]: unknown;
}

export interface FfprobeData {
  streams: FfprobeStream[];
  format: FfprobeFormat;
  chapters: FfprobeChapter[];
}

export interface ScreenshotsConfig {
  count?: number;
  timemarks?: Array<number | string>;
  timestamps?: Array<number | string>;
  folder?: string;
  filename?: string;
  size?: string;
}
