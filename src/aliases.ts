/** Every other name fluent-ffmpeg gives to a method: main name -> aliases. */
export const ALIASES = {
  input: ["addInput", "mergeAdd"],
  inputFormat: ["withInputFormat", "fromFormat"],
  inputFPS: [
    "withInputFps",
    "withInputFPS",
    "withFpsInput",
    "withFPSInput",
    "inputFps",
    "fpsInput",
    "FPSInput",
  ],
  native: ["nativeFramerate", "withNativeFramerate"],
  seekInput: ["setStartTime"],
  inputOptions: [
    "addInputOption",
    "addInputOptions",
    "withInputOption",
    "withInputOptions",
    "inputOption",
  ],
  output: ["addOutput"],
  outputOptions: [
    "addOutputOption",
    "addOutputOptions",
    "addOption",
    "addOptions",
    "withOutputOption",
    "withOutputOptions",
    "withOption",
    "withOptions",
    "outputOption",
  ],
  format: ["toFormat", "withOutputFormat", "outputFormat"],
  seek: ["seekOutput"],
  duration: ["withDuration", "setDuration"],
  noVideo: ["withNoVideo"],
  videoCodec: ["withVideoCodec"],
  videoBitrate: ["withVideoBitrate"],
  videoFilters: ["withVideoFilter", "withVideoFilters", "videoFilter"],
  fps: [
    "withOutputFps",
    "withOutputFPS",
    "withFpsOutput",
    "withFPSOutput",
    "withFps",
    "withFPS",
    "outputFPS",
    "outputFps",
    "fpsOutput",
    "FPSOutput",
    "FPS",
  ],
  frames: ["takeFrames", "withFrames"],
  size: ["withSize", "setSize"],
  aspect: ["withAspect", "withAspectRatio", "setAspect", "setAspectRatio", "aspectRatio"],
  autopad: [
    "applyAutopadding",
    "applyAutoPadding",
    "applyAutopad",
    "applyAutoPad",
    "withAutopadding",
    "withAutoPadding",
    "withAutopad",
    "withAutoPad",
    "autoPad",
  ],
  keepDAR: ["keepPixelAspect", "keepDisplayAspect", "keepDisplayAspectRatio"],
  noAudio: ["withNoAudio"],
  audioCodec: ["withAudioCodec"],
  audioBitrate: ["withAudioBitrate"],
  audioChannels: ["withAudioChannels"],
  audioFrequency: ["withAudioFrequency"],
  audioQuality: ["withAudioQuality"],
  audioFilters: ["withAudioFilter", "withAudioFilters", "audioFilter"],
  complexFilter: ["filterGraph"],
  preset: ["usingPreset"],
  flvmeta: ["updateFlvMetadata"],
  getArgs: ["_getArguments"],
  getAvailableFilters: ["availableFilters"],
  getAvailableCodecs: ["availableCodecs"],
  getAvailableEncoders: ["availableEncoders"],
  getAvailableFormats: ["availableFormats"],
  save: ["saveToFile"],
  pipe: ["writeToStream", "stream"],
  screenshots: ["takeScreenshots", "thumbnail", "thumbnails", "screenshot"],
  mergeToFile: ["concatenate", "concat"],
  run: ["exec", "execute"],
} as const;

type Aliases = typeof ALIASES;

/** The type of each alias is the type of the method it points to. */
export interface AliasMethods<C extends Record<keyof Aliases, unknown>> {
  addInput: C["input"];
  mergeAdd: C["input"];
  withInputFormat: C["inputFormat"];
  fromFormat: C["inputFormat"];
  withInputFps: C["inputFPS"];
  withInputFPS: C["inputFPS"];
  withFpsInput: C["inputFPS"];
  withFPSInput: C["inputFPS"];
  inputFps: C["inputFPS"];
  fpsInput: C["inputFPS"];
  FPSInput: C["inputFPS"];
  nativeFramerate: C["native"];
  withNativeFramerate: C["native"];
  setStartTime: C["seekInput"];
  addInputOption: C["inputOptions"];
  addInputOptions: C["inputOptions"];
  withInputOption: C["inputOptions"];
  withInputOptions: C["inputOptions"];
  inputOption: C["inputOptions"];
  addOutput: C["output"];
  addOutputOption: C["outputOptions"];
  addOutputOptions: C["outputOptions"];
  addOption: C["outputOptions"];
  addOptions: C["outputOptions"];
  withOutputOption: C["outputOptions"];
  withOutputOptions: C["outputOptions"];
  withOption: C["outputOptions"];
  withOptions: C["outputOptions"];
  outputOption: C["outputOptions"];
  toFormat: C["format"];
  withOutputFormat: C["format"];
  outputFormat: C["format"];
  seekOutput: C["seek"];
  withDuration: C["duration"];
  setDuration: C["duration"];
  withNoVideo: C["noVideo"];
  withVideoCodec: C["videoCodec"];
  withVideoBitrate: C["videoBitrate"];
  withVideoFilter: C["videoFilters"];
  withVideoFilters: C["videoFilters"];
  videoFilter: C["videoFilters"];
  withOutputFps: C["fps"];
  withOutputFPS: C["fps"];
  withFpsOutput: C["fps"];
  withFPSOutput: C["fps"];
  withFps: C["fps"];
  withFPS: C["fps"];
  outputFPS: C["fps"];
  outputFps: C["fps"];
  fpsOutput: C["fps"];
  FPSOutput: C["fps"];
  FPS: C["fps"];
  takeFrames: C["frames"];
  withFrames: C["frames"];
  withSize: C["size"];
  setSize: C["size"];
  withAspect: C["aspect"];
  withAspectRatio: C["aspect"];
  setAspect: C["aspect"];
  setAspectRatio: C["aspect"];
  aspectRatio: C["aspect"];
  applyAutopadding: C["autopad"];
  applyAutoPadding: C["autopad"];
  applyAutopad: C["autopad"];
  applyAutoPad: C["autopad"];
  withAutopadding: C["autopad"];
  withAutoPadding: C["autopad"];
  withAutopad: C["autopad"];
  withAutoPad: C["autopad"];
  autoPad: C["autopad"];
  keepPixelAspect: C["keepDAR"];
  keepDisplayAspect: C["keepDAR"];
  keepDisplayAspectRatio: C["keepDAR"];
  withNoAudio: C["noAudio"];
  withAudioCodec: C["audioCodec"];
  withAudioBitrate: C["audioBitrate"];
  withAudioChannels: C["audioChannels"];
  withAudioFrequency: C["audioFrequency"];
  withAudioQuality: C["audioQuality"];
  withAudioFilter: C["audioFilters"];
  withAudioFilters: C["audioFilters"];
  audioFilter: C["audioFilters"];
  filterGraph: C["complexFilter"];
  usingPreset: C["preset"];
  updateFlvMetadata: C["flvmeta"];
  _getArguments: C["getArgs"];
  availableFilters: C["getAvailableFilters"];
  availableCodecs: C["getAvailableCodecs"];
  availableEncoders: C["getAvailableEncoders"];
  availableFormats: C["getAvailableFormats"];
  saveToFile: C["save"];
  writeToStream: C["pipe"];
  stream: C["pipe"];
  takeScreenshots: C["screenshots"];
  thumbnail: C["screenshots"];
  thumbnails: C["screenshots"];
  screenshot: C["screenshots"];
  concatenate: C["mergeToFile"];
  concat: C["mergeToFile"];
  exec: C["run"];
  execute: C["run"];
}

export function applyAliases(prototype: object): void {
  const proto = prototype as Record<string, unknown>;
  for (const [name, aliases] of Object.entries(ALIASES)) {
    for (const alias of aliases) proto[alias] = proto[name];
  }
}
