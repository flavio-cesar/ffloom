import type { CodecData, ProgressEvent } from "./types.js";

/**
 * "HH:MM:SS.ms", "MM:SS", "SS" or a number, in seconds. Returns null when invalid or N/A.
 */
export function timemarkToSeconds(timemark: string | number): number | null {
  if (typeof timemark === "number") {
    return Number.isFinite(timemark) ? timemark : null;
  }
  const match = timemark.trim().match(/^(-)?(?:(?:(\d+):)?(\d+):)?(\d+(?:\.\d*)?|\.\d+)$/);
  if (!match) return null;
  const seconds = Number(match[2] ?? 0) * 3600 + Number(match[3] ?? 0) * 60 + Number(match[4]);
  return match[1] ? -seconds : seconds;
}

/**
 * Parse one FFmpeg status line. Tolerates N/A values and the "KiB" unit of FFmpeg 7+.
 */
export function parseProgressLine(line: string, totalSeconds?: number): ProgressEvent | null {
  // Status lines start with "frame=" (video) or "size=" (audio only). Filters may log "time=" too.
  if (!/^\s*(frame|L?size)=/.test(line)) return null;
  const timemark = line.match(/\btime=\s*(\S+)/)?.[1];
  if (!timemark) return null;

  const number = (re: RegExp) => {
    const value = Number(line.match(re)?.[1]);
    return Number.isFinite(value) ? value : 0;
  };

  const size = line.match(/size=\s*(\d+)\s*([kKMG]?)i?B?/);
  const unit = { M: 1024, G: 1024 * 1024 }[size?.[2] ?? ""] ?? 1;

  const event: ProgressEvent = {
    frames: number(/frame=\s*(\d+)/),
    currentFps: number(/fps=\s*([\d.]+)/),
    currentKbps: number(/bitrate=\s*([\d.]+)\s*kbits\/s/),
    targetSize: size ? Number(size[1]) * unit : 0,
    timemark,
  };

  const seconds = timemarkToSeconds(timemark);
  if (totalSeconds && totalSeconds > 0 && seconds !== null) {
    event.percent = Math.min(100, Math.max(0, (seconds / totalSeconds) * 100));
  }
  return event;
}

/** Collects what FFmpeg prints about each input before it starts encoding. */
export class CodecDataParser {
  private inputs: CodecData[] = [];
  private inInput = false;
  private done = false;

  /** Duration of the first input, used as the base for progress percent. */
  public get durationSeconds(): number | undefined {
    const seconds = timemarkToSeconds(this.inputs[0]?.duration ?? "");
    return seconds !== null && seconds > 0 ? seconds : undefined;
  }

  /** Returns one entry per input, once, when FFmpeg finishes describing them. */
  public feed(line: string): CodecData[] | null {
    if (this.done) return null;

    const input = line.match(/^Input #\d+, (\S+),/);
    if (input) {
      this.inInput = true;
      this.inputs.push({
        format: input[1],
        audio: "",
        video: "",
        duration: "",
        audio_details: [],
        video_details: [],
      });
      return null;
    }
    if (/^Output #\d+/.test(line)) this.inInput = false;
    if (/^Stream mapping:|^Press (\[q\]|ctrl-c) to stop/.test(line)) {
      this.done = true;
      return this.inputs;
    }

    const current = this.inputs[this.inputs.length - 1];
    if (this.inInput && current) {
      const duration = line.match(/^\s*Duration: ([^,]+)/);
      const stream = line.match(/^\s*Stream #.*?: (Audio|Video): (.*)$/);
      if (duration) {
        current.duration = duration[1];
      } else if (stream) {
        const details = stream[2].split(", ");
        const kind = stream[1] === "Audio" ? "audio" : "video";
        current[kind] = details[0];
        current[`${kind}_details`] = details;
      }
    }
    return null;
  }
}
