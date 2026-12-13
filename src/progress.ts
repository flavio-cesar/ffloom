import type { CodecData, ProgressEvent } from "./types.js";

/**
 * Convert an FFmpeg timemark string ("HH:MM:SS.ms" or seconds) into seconds.
 * Returns null if invalid or N/A.
 */
export function timemarkToSeconds(timemark: string | number): number | null {
  if (typeof timemark === "number") {
    return Number.isFinite(timemark) ? timemark : null;
  }
  const s = timemark.trim();
  if (!s || s === "N/A") return null;

  const negative = s.startsWith("-");
  const clean = negative ? s.slice(1) : s;
  const parts = clean.split(":");
  let secs = 0;

  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const sec = Number(parts[2]);
    if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(sec)) {
      return null;
    }
    secs = h * 3600 + m * 60 + sec;
  } else if (parts.length === 2) {
    const m = Number(parts[0]);
    const sec = Number(parts[1]);
    if (!Number.isFinite(m) || !Number.isFinite(sec)) return null;
    secs = m * 60 + sec;
  } else {
    const num = Number(clean);
    if (!Number.isFinite(num)) return null;
    secs = num;
  }

  return negative ? -secs : secs;
}

/**
 * Parse a single FFmpeg stderr status line into a ProgressEvent (ADR-08).
 * Tolerant to N/A values and modern FFmpeg 7-9 formatting (size in KiB/kB).
 */
export function parseProgressLine(
  line: string,
  totalDurationSeconds?: number
): ProgressEvent | null {
  if (!line.includes("time=")) {
    return null;
  }

  const timeMatch = line.match(/time=\s*([^\s]+)/);
  if (!timeMatch) return null;
  const timemark = timeMatch[1];

  const frameMatch = line.match(/frame=\s*(\d+)/);
  const fpsMatch = line.match(/fps=\s*([\d.]+)/);
  const sizeMatch = line.match(/(?:L?size)=\s*([\d.]+)\s*(Ki?B|kB|Mi?B|B)?/i);
  const bitrateMatch = line.match(/bitrate=\s*([\d.]+)\s*kbits\/s/i);

  let targetSize = 0;
  if (sizeMatch) {
    const rawSize = Number(sizeMatch[1]);
    const unit = (sizeMatch[2] || "kB").toLowerCase();
    if (Number.isFinite(rawSize)) {
      if (unit === "mib" || unit === "mb") targetSize = Math.round(rawSize * 1024);
      else if (unit === "b") targetSize = Math.round(rawSize / 1024);
      else targetSize = Math.round(rawSize);
    }
  }

  const frames = frameMatch ? Number(frameMatch[1]) : 0;
  const currentFps = fpsMatch ? Number(fpsMatch[1]) : 0;
  const currentKbps = bitrateMatch ? Number(bitrateMatch[1]) : 0;

  let percent: number | undefined;
  if (totalDurationSeconds && totalDurationSeconds > 0) {
    const currentSec = timemarkToSeconds(timemark);
    if (currentSec !== null && currentSec >= 0) {
      percent = Math.min(100, Math.max(0, (currentSec / totalDurationSeconds) * 100));
    }
  }

  return {
    frames,
    currentFps,
    currentKbps,
    targetSize,
    timemark,
    ...(percent !== undefined ? { percent } : {}),
  };
}

/**
 * Stateful parser extracting CodecData + total duration from FFmpeg stderr lines.
 */
export class CodecDataParser {
  public format = "";
  public duration = "";
  public durationSeconds: number | undefined;
  public video = "";
  public videoDetails: string[] = [];
  public audio = "";
  public audioDetails: string[] = [];
  public emitted = false;

  public feed(line: string): CodecData | null {
    if (this.emitted) return null;

    const inputMatch = line.match(/^Input #\d+,\s*([^,]+),\s*from/);
    if (inputMatch && !this.format) {
      this.format = inputMatch[1].trim();
    }

    const durMatch = line.match(/Duration:\s*([^\s,]+)/);
    if (durMatch && !this.duration) {
      this.duration = durMatch[1].trim();
      const secs = timemarkToSeconds(this.duration);
      if (secs !== null && secs > 0) {
        this.durationSeconds = secs;
      }
    }

    const videoMatch = line.match(/Stream #\d+:\d+.*Video:\s*(.+)$/);
    if (videoMatch && !this.video) {
      const details = videoMatch[1].split(",").map((s) => s.trim());
      this.video = details[0] || "";
      this.videoDetails = details;
    }

    const audioMatch = line.match(/Stream #\d+:\d+.*Audio:\s*(.+)$/);
    if (audioMatch && !this.audio) {
      const details = audioMatch[1].split(",").map((s) => s.trim());
      this.audio = details[0] || "";
      this.audioDetails = details;
    }

    if (/^Output #\d+|^Stream mapping:|^Press \[q\]/.test(line.trim())) {
      this.emitted = true;
      return {
        format: this.format,
        audio: this.audio,
        video: this.video,
        duration: this.duration,
        audio_details: this.audioDetails,
        video_details: this.videoDetails,
      };
    }

    return null;
  }
}
