import { execFile } from "node:child_process";
import { FfloomError } from "./errors.js";
import { resolveFfmpegExecutable } from "./state.js";
import type { Codecs, Encoders, Filters, Formats } from "./types.js";

/**
 * These lists are only read when you ask for them. ffloom never checks a command against
 * them before running it, because their layout changes between FFmpeg releases.
 */
async function table(flag: string, bin?: string): Promise<string[]> {
  const file = resolveFfmpegExecutable(bin);
  return new Promise((resolve, reject) => {
    execFile(
      file,
      ["-hide_banner", flag],
      { windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (cause, stdout) =>
        cause
          ? reject(
              new FfloomError(`Cannot read "ffmpeg ${flag}": ${cause.message}`, {
                code: "ERR_CAPABILITIES",
                cause,
              })
            )
          : resolve(stdout.split(/\r?\n/))
    );
  });
}

const MEDIA: Record<string, string> = { V: "video", A: "audio", S: "subtitle" };

export async function getFilters(bin?: string): Promise<Filters> {
  const kind = (io: string) => ({ A: "audio", V: "video", "|": "none", N: "dynamic" })[io[0]]!;
  const out: Filters = {};
  for (const line of await table("-filters", bin)) {
    const m = line.match(/^ [A-Z. ]{2,3} (\S+) +([AVN]+|\|)->([AVN]+|\|) +(.*)$/);
    if (!m) continue;
    out[m[1]] = {
      description: m[4],
      input: kind(m[2]),
      multipleInputs: m[2].length > 1 || m[2] === "N",
      output: kind(m[3]),
      multipleOutputs: m[3].length > 1 || m[3] === "N",
    };
  }
  return out;
}

export async function getCodecs(bin?: string): Promise<Codecs> {
  const out: Codecs = {};
  for (const line of await table("-codecs", bin)) {
    const m = line.match(/^ ([D.])([E.])([VAS])([I.])([L.])([S.]) ([^\s=]\S*) +(.*)$/);
    if (!m) continue;
    const base = {
      type: MEDIA[m[3]],
      description: m[8],
      intraFrameOnly: m[4] === "I",
      isLossy: m[5] === "L",
      isLossless: m[6] === "S",
    };
    out[m[7]] = { ...base, canDecode: m[1] === "D", canEncode: m[2] === "E" };
    const names = (kind: string) =>
      m[8].match(new RegExp(`\\(${kind}: ([^)]+)\\)`))?.[1].trim().split(/\s+/) ?? [];
    for (const name of names("encoders")) {
      out[name] = { ...(out[name] ?? { ...base, canDecode: false }), canEncode: true };
    }
    for (const name of names("decoders")) {
      out[name] = { ...(out[name] ?? { ...base, canEncode: false }), canDecode: true };
    }
  }
  return out;
}

export async function getEncoders(bin?: string): Promise<Encoders> {
  const out: Encoders = {};
  for (const line of await table("-encoders", bin)) {
    const m = line.match(/^ ([VAS])([F.])([S.])([X.])([B.])([D.]) ([^\s=]\S*) +(.*)$/);
    if (!m) continue;
    out[m[7]] = {
      type: MEDIA[m[1]],
      description: m[8],
      frameMT: m[2] === "F",
      sliceMT: m[3] === "S",
      experimental: m[4] === "X",
      drawHorizBand: m[5] === "B",
      directRendering: m[6] === "D",
    };
  }
  return out;
}

export async function getFormats(bin?: string): Promise<Formats> {
  const out: Formats = {};
  for (const line of await table("-formats", bin)) {
    // The third column ("d", is a device) only exists in FFmpeg 7 and later.
    const m = line.match(/^ ([D ])([E ])[d ]? +([^\s=]\S*)(?: +(.*))?$/);
    if (!m || (m[1] === " " && m[2] === " ")) continue;
    for (const name of m[3].split(",")) {
      const format = (out[name] ??= { description: m[4] ?? "", canDemux: false, canMux: false });
      format.canDemux ||= m[1] === "D";
      format.canMux ||= m[2] === "E";
    }
  }
  return out;
}
