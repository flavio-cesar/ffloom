import fs from "node:fs/promises";
import path from "node:path";
import type { FfmpegCommand } from "./command.js";
import { FfloomError } from "./errors.js";
import { linkLabel } from "./filters.js";
import { timemarkToSeconds } from "./progress.js";
import type { FfprobeData, FfprobeStream, FilterSpec, ScreenshotsConfig } from "./types.js";
import { buildSizeFilters } from "./videosize.js";

const invalid = (message: string) => new FfloomError(message, { code: "ERR_INVALID_ARG" });

/** Check what can be checked before anything runs, so mistakes throw at the call site. */
export function readConfig(
  input: ScreenshotsConfig | number | undefined,
  folder?: string
): Required<Pick<ScreenshotsConfig, "folder" | "filename">> & {
  marks: Array<number | string>;
  size?: string;
} {
  const config = typeof input === "number" ? { count: input } : (input ?? { count: 1 });
  let marks = config.timestamps ?? config.timemarks;
  if (!marks) {
    const count = config.count;
    if (!count) {
      throw invalid("Cannot take screenshots: neither a count nor a timemark list are specified");
    }
    marks = Array.from({ length: count }, (_, i) => `${(100 / (count + 1)) * (i + 1)}%`);
  }
  if (config.size !== undefined) buildSizeFilters({ size: config.size });
  return {
    marks,
    size: config.size,
    folder: config.folder ?? folder ?? ".",
    filename: config.filename ?? "tn.png",
  };
}

function biggestVideo(data: FfprobeData): FfprobeStream {
  const videos = data.streams.filter((s) => s.codec_type === "video" && s.width && s.height);
  if (!videos.length) throw invalid("No video stream in input, cannot take screenshots");
  return videos.reduce((a, b) => (b.width! * b.height! > a.width! * a.height! ? b : a));
}

/**
 * Work out timemarks and file names, then set the command up to write every screenshot
 * in a single ffmpeg run.
 */
export async function prepareScreenshots(
  command: FfmpegCommand,
  source: unknown,
  config: ReturnType<typeof readConfig>
): Promise<{ filenames: string[]; apply: () => void }> {
  let cached: Promise<FfprobeData> | undefined;
  const probe = () => {
    if (typeof source !== "string") {
      throw invalid(
        "Cannot compute screenshot timemarks or sizes with an input stream, please specify fixed timemarks"
      );
    }
    return (cached ??= command.ffprobeAsync());
  };

  const seconds: number[] = [];
  for (const mark of config.marks) {
    const percent = String(mark).match(/^([\d.]+)%$/);
    let value: number | null;
    if (percent) {
      const data = await probe();
      const own = Number(biggestVideo(data).duration);
      const duration = Number.isNaN(own) ? Number(data.format.duration) : own;
      if (Number.isNaN(duration)) {
        throw invalid("Could not get input duration, please specify fixed timemarks");
      }
      value = (duration * Number(percent[1])) / 100;
    } else {
      value = timemarkToSeconds(mark);
    }
    if (value === null || Number.isNaN(value)) throw invalid(`Invalid timemark: ${mark}`);
    seconds.push(value);
  }
  seconds.sort((a, b) => a - b);

  let pattern = config.filename;
  if (!path.extname(pattern)) pattern += ".png";
  if (seconds.length > 1 && !/%(s|0*i)/.test(pattern)) {
    const { dir, name, ext } = path.parse(pattern);
    pattern = path.join(dir, `${name}_%i${ext}`);
  }
  if (/%[bf]/.test(pattern)) {
    if (typeof source !== "string") {
      throw invalid("Cannot replace %f or %b when using an input stream");
    }
    const { base, name } = path.parse(source);
    pattern = pattern.replace(/%f/g, () => base).replace(/%b/g, () => name);
  }
  if (/%[whr]/.test(pattern)) {
    const [width, height] = await outputSize(config.size, probe);
    pattern = pattern
      .replace(/%r/g, "%wx%h")
      .replace(/%w/g, String(width))
      .replace(/%h/g, String(height));
  }
  const filenames = seconds.map((mark, i) =>
    pattern
      .replace(/%s/g, String(mark))
      .replace(/%(0*)i/g, (_, zeros: string) => String(i + 1).padStart(zeros.length + 1, "0"))
  );

  await fs.mkdir(path.resolve(command.options.cwd ?? ".", config.folder), { recursive: true });

  return {
    filenames,
    apply() {
      const filters: FilterSpec[] = buildSizeFilters({ size: config.size }).map((filter, i) => ({
        ...filter,
        inputs: i > 0 ? `size${i - 1}` : undefined,
        outputs: `size${i}`,
      }));
      filters.push({
        filter: "split",
        options: seconds.length,
        inputs: filters.length ? `size${filters.length - 1}` : undefined,
        outputs: seconds.map((_, i) => `screen${i}`),
      });
      command.seekInput(seconds[0]);
      seconds.forEach((mark, i) => {
        command.output(path.join(config.folder, filenames[i])).frames(1).map(linkLabel(`screen${i}`));
        if (i > 0) command.seek(mark - seconds[0]);
      });
      command.complexFilter(filters);
    },
  };
}

async function outputSize(
  size: string | undefined,
  probe: () => Promise<FfprobeData>
): Promise<[number, number]> {
  const even = (n: number) => Math.round(n / 2) * 2;
  const fixed = size?.match(/^(\d+)x(\d+)$/);
  if (fixed) return [Number(fixed[1]), Number(fixed[2])];
  const video = biggestVideo(await probe());
  let [width, height] = [video.width!, video.height!];
  const byWidth = size?.match(/^(\d+)x\?$/);
  const byHeight = size?.match(/^\?x(\d+)$/);
  const percent = size?.match(/^([\d.]+)%$/);
  if (byWidth) [width, height] = [Number(byWidth[1]), (height * Number(byWidth[1])) / width];
  else if (byHeight) [width, height] = [(width * Number(byHeight[1])) / height, Number(byHeight[1])];
  else if (percent) {
    const ratio = Number(percent[1]) / 100;
    [width, height] = [width * ratio, height * ratio];
  }
  return [even(width), even(height)];
}
