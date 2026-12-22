import { getCodecs, getEncoders, getFilters, getFormats } from "./capabilities.js";
import { FfmpegCommand as Command } from "./command.js";
import * as errors from "./errors.js";
import * as probe from "./ffprobe.js";
import * as progress from "./progress.js";
import * as state from "./state.js";
import type * as T from "./types.js";

/** Create a command. Also works as `new ffmpeg(input, options)`. */
function ffloom(options?: T.FfmpegCommandOptions): Command;
function ffloom(input?: T.FfmpegInput, options?: T.FfmpegCommandOptions): Command;
function ffloom(
  input?: T.FfmpegInput | T.FfmpegCommandOptions,
  options?: T.FfmpegCommandOptions
): Command {
  return new Command(input, options);
}

// `command instanceof ffmpeg` and methods added to `ffmpeg.prototype` work as in fluent-ffmpeg.
ffloom.prototype = Command.prototype;

namespace ffloom {
  export type FfmpegCommand = Command;
  export const FfmpegCommand = Command;
  export type FfloomError = errors.FfloomError;
  export const FfloomError = errors.FfloomError;
  export type NotSupportedError = errors.NotSupportedError;
  export const NotSupportedError = errors.NotSupportedError;

  export const ffprobe = probe.ffprobe;
  export const ffprobeAsync = probe.ffprobeAsync;

  export const setFfmpegPath = state.setFfmpegPath;
  export const setFfprobePath = state.setFfprobePath;
  export function setFlvtoolPath(binPath?: string): never {
    return new Command().setFlvtoolPath(binPath);
  }
  export const getConfiguredFfmpegPath = state.getConfiguredFfmpegPath;
  export const getConfiguredFfprobePath = state.getConfiguredFfprobePath;
  export const resolveFfmpegExecutable = state.resolveFfmpegExecutable;
  export const resolveFfprobeExecutable = state.resolveFfprobeExecutable;

  export const getAvailableFilters = (cb: (err: any, filters: T.Filters) => void): void =>
    probe.toCallback(getFilters(), cb);
  export const getAvailableCodecs = (cb: (err: any, codecs: T.Codecs) => void): void =>
    probe.toCallback(getCodecs(), cb);
  export const getAvailableEncoders = (cb: (err: any, encoders: T.Encoders) => void): void =>
    probe.toCallback(getEncoders(), cb);
  export const getAvailableFormats = (cb: (err: any, formats: T.Formats) => void): void =>
    probe.toCallback(getFormats(), cb);
  export const availableFilters = getAvailableFilters;
  export const availableCodecs = getAvailableCodecs;
  export const availableEncoders = getAvailableEncoders;
  export const availableFormats = getAvailableFormats;

  export const timemarkToSeconds = progress.timemarkToSeconds;

  // Names used by @types/fluent-ffmpeg.
  export type FfmpegCommandLogger = T.FfmpegLogger;
  export type FfmpegCommandOptions = T.FfmpegCommandOptions;
  export type FilterSpecification = T.FilterSpecObject;
  export type AudioVideoFilter = T.FilterSpecObject;
  export type PresetFunction = (command: Command) => void;
  export type ScreenshotsConfig = T.ScreenshotsConfig;
  export type FfprobeData = T.FfprobeData;
  export type FfprobeStream = T.FfprobeStream;
  export type FfprobeFormat = T.FfprobeFormat;
  export type FfprobeStreamDisposition = Record<string, any>;
  export type Filter = T.Filter;
  export type Filters = T.Filters;
  export type FiltersCallback = (err: Error, filters: T.Filters) => void;
  export type Codec = T.Codec;
  export type Codecs = T.Codecs;
  export type CodecsCallback = (err: Error, codecs: T.Codecs) => void;
  export type Encoder = T.Encoder;
  export type Encoders = T.Encoders;
  export type EncodersCallback = (err: Error, encoders: T.Encoders) => void;
  export type Format = T.Format;
  export type Formats = T.Formats;
  export type FormatsCallback = (err: Error, formats: T.Formats) => void;

  // ffloom's own.
  export type FfmpegInput = T.FfmpegInput;
  export type FfmpegOutput = T.FfmpegOutput;
  export type FilterSpec = T.FilterSpec;
  export type FfprobeOptions = T.FfprobeOptions;
  export type FfprobeChapter = T.FfprobeChapter;
  export type CodecData = T.CodecData;
  export type ProgressEvent = T.ProgressEvent;
  export type PipeOptions = T.PipeOptions;
  export type RunAsyncOptions = T.RunAsyncOptions;
  export type RunResult = T.RunResult;
}

// For tools that read `require("ffloom").default`.
Object.defineProperty(ffloom, "default", { value: ffloom });

export = ffloom;
