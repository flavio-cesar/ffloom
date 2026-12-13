import { FfmpegCommand } from "./command.js";
import { FfloomError, NotSupportedError } from "./errors.js";
import { ffprobe, ffprobeAsync, normalizeFfprobeJson } from "./ffprobe.js";
import { parseProgressLine, timemarkToSeconds } from "./progress.js";
import {
  getConfiguredFfmpegPath,
  getConfiguredFfprobePath,
  resolveFfmpegExecutable,
  resolveFfprobeExecutable,
  setFfmpegPath,
  setFfprobePath,
} from "./state.js";
import type { FfmpegCommandOptions, FfmpegInput } from "./types.js";

export interface FfloomFactory {
  (input?: FfmpegInput | FfmpegCommandOptions, options?: FfmpegCommandOptions): FfmpegCommand;
  FfmpegCommand: typeof FfmpegCommand;
  FfloomError: typeof FfloomError;
  NotSupportedError: typeof NotSupportedError;
  setFfmpegPath: typeof setFfmpegPath;
  setFfprobePath: typeof setFfprobePath;
  getConfiguredFfmpegPath: typeof getConfiguredFfmpegPath;
  getConfiguredFfprobePath: typeof getConfiguredFfprobePath;
  resolveFfmpegExecutable: typeof resolveFfmpegExecutable;
  resolveFfprobeExecutable: typeof resolveFfprobeExecutable;
  ffprobe: typeof ffprobe;
  ffprobeAsync: typeof ffprobeAsync;
  normalizeFfprobeJson: typeof normalizeFfprobeJson;
  parseProgressLine: typeof parseProgressLine;
  timemarkToSeconds: typeof timemarkToSeconds;
}

const ffloomImpl = function ffloom(
  input?: FfmpegInput | FfmpegCommandOptions,
  options?: FfmpegCommandOptions
): FfmpegCommand {
  return new FfmpegCommand(input, options);
} as FfloomFactory;

ffloomImpl.FfmpegCommand = FfmpegCommand;
ffloomImpl.FfloomError = FfloomError;
ffloomImpl.NotSupportedError = NotSupportedError;
ffloomImpl.setFfmpegPath = setFfmpegPath;
ffloomImpl.setFfprobePath = setFfprobePath;
ffloomImpl.getConfiguredFfmpegPath = getConfiguredFfmpegPath;
ffloomImpl.getConfiguredFfprobePath = getConfiguredFfprobePath;
ffloomImpl.resolveFfmpegExecutable = resolveFfmpegExecutable;
ffloomImpl.resolveFfprobeExecutable = resolveFfprobeExecutable;
ffloomImpl.ffprobe = ffprobe;
ffloomImpl.ffprobeAsync = ffprobeAsync;
ffloomImpl.normalizeFfprobeJson = normalizeFfprobeJson;
ffloomImpl.parseProgressLine = parseProgressLine;
ffloomImpl.timemarkToSeconds = timemarkToSeconds;

export default ffloomImpl;
export {
  FfmpegCommand,
  FfloomError,
  NotSupportedError,
  ffprobe,
  ffprobeAsync,
  normalizeFfprobeJson,
  parseProgressLine,
  timemarkToSeconds,
  setFfmpegPath,
  setFfprobePath,
  getConfiguredFfmpegPath,
  getConfiguredFfprobePath,
  resolveFfmpegExecutable,
  resolveFfprobeExecutable,
};
export * from "./types.js";
