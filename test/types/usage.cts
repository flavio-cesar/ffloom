// Compiled, never run. Mirrors how @types/fluent-ffmpeg is used in real code.
import ffmpeg, { type FfprobeData, FfmpegCommand, ffprobeAsync } from "ffloom";
import { PassThrough } from "node:stream";

let command: ffmpeg.FfmpegCommand = ffmpeg("in.mp4", { timeout: 3 });
command = ffmpeg({ source: "in.mp4" });
const other: FfmpegCommand = new FfmpegCommand("in.mp4");
const config: ffmpeg.ScreenshotsConfig = { count: 2, timemarks: ["50%"], fastSeek: true };
const filters: ffmpeg.FilterSpecification[] = [{ filter: "scale", options: { w: 1 }, inputs: "0:v", outputs: ["a"] }];

command
  .withVideoCodec("libx264")
  .addOption("-crf", "20")
  .outputOptions(["-an"])
  .videoFilters(filters)
  .complexFilter(filters, ["a"])
  .on("progress", (p) => p.percent?.toFixed())
  .on("codecData", (data) => data.video_details.length)
  .on("error", (err, stdout, stderr) => console.log(err.message, stdout, stderr))
  .screenshots(config)
  .save("out.mp4");

const stream: PassThrough = other.pipe();
other.pipe(new PassThrough(), { end: true });
ffmpeg.ffprobe("in.mp4", (err: any, data: ffmpeg.FfprobeData) => data.streams[0].width);
ffmpeg.ffprobe("in.mp4", 0, ["-show_frames"], (_err, data) => data.format.duration);
ffmpeg.getAvailableCodecs((_err, codecs) => codecs.aac.canEncode);
const probe: Promise<FfprobeData> = ffprobeAsync("in.mp4");
const result: Promise<{ stdout: string; stderr: string }> = command.saveAsync("o.mp4", { signal: new AbortController().signal });
export { probe, result, stream };
import required = require("ffloom");
const viaRequire: required.FfmpegCommand = required("in.mp4").size("50%");
export { viaRequire };
