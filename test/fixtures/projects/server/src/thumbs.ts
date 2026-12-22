/// <reference types="fluent-ffmpeg" />
// Moved here from the old fluent-ffmpeg helper.
import ffmpeg, { type FfprobeData } from "fluent-ffmpeg";
import * as path from 'path';

export function thumbnail(file: string, folder: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    let names: string[] = [];
    ffmpeg(file)
      .on("filenames", (list: string[]) => (names = list))
      .on("end", () => resolve(names.map((n) => path.join(folder, n))))
      .on("error", reject)
      .screenshots({ timemarks: ["50%"], filename: "%b.png", folder, size: "32x?" });
  });
}

export const probe = (file: string) =>
  new Promise<FfprobeData>((resolve, reject) =>
    ffmpeg.ffprobe(file, (err, data) => (err ? reject(err) : resolve(data)))
  );
