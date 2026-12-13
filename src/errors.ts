export class FfloomError extends Error {
  public readonly code: string;
  public readonly stderr?: string;
  public readonly exitCode?: number | null;
  public readonly signal?: NodeJS.Signals | null;

  constructor(
    message: string,
    opts?: {
      code?: string;
      stderr?: string;
      exitCode?: number | null;
      signal?: NodeJS.Signals | null;
      cause?: unknown;
    }
  ) {
    super(message, opts?.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "FfloomError";
    this.code = opts?.code ?? "FFLOOM_ERROR";
    this.stderr = opts?.stderr;
    this.exitCode = opts?.exitCode;
    this.signal = opts?.signal;
  }
}

export class NotSupportedError extends FfloomError {
  public readonly method: string;
  public readonly alternative: string;

  constructor(method: string, alternative: string) {
    super(
      `${method} is not supported in ffloom v0.1. ${alternative}`,
      { code: "ERR_NOT_SUPPORTED" }
    );
    this.name = "NotSupportedError";
    this.method = method;
    this.alternative = alternative;
  }
}

/**
 * Enrich common FFmpeg failure messages with actionable hints (ADR-09).
 */
export function buildProcessError(
  exitCode: number | null,
  signal: NodeJS.Signals | null,
  stderr: string
): FfloomError {
  const tail = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-5)
    .join(" | ");

  let hint = "";
  if (/muxer does not support non seekable output/i.test(stderr)) {
    hint =
      " Hint: writing MP4 to a stream requires fragmented MP4 flags, e.g. .outputOptions(['-movflags', 'frag_keyframe+empty_moov']).";
  }

  const reason = signal
    ? `ffmpeg was killed with signal ${signal}`
    : `ffmpeg exited with code ${exitCode}`;

  const message = tail ? `${reason}: ${tail}${hint}` : `${reason}${hint}`;
  return new FfloomError(message, {
    code: signal ? "ERR_FFMPEG_KILLED" : "ERR_FFMPEG_EXIT",
    stderr,
    exitCode,
    signal,
  });
}
