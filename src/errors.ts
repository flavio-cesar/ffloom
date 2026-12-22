interface FfloomErrorOptions {
  code?: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  cause?: unknown;
}

export class FfloomError extends Error {
  public readonly code: string;
  public readonly stderr?: string;
  public readonly exitCode?: number | null;
  public readonly signal?: NodeJS.Signals | null;
  /** Original error when the readable passed to .input() failed. */
  public inputStreamError?: Error;
  /** Original error when the writable passed to .output() failed. */
  public outputStreamError?: Error;

  constructor(message: string, opts: FfloomErrorOptions = {}) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "FfloomError";
    this.code = opts.code ?? "FFLOOM_ERROR";
    this.stderr = opts.stderr;
    this.exitCode = opts.exitCode;
    this.signal = opts.signal;
  }
}

export class NotSupportedError extends FfloomError {
  public readonly method: string;
  public readonly alternative: string;

  constructor(method: string, alternative: string) {
    super(`${method} is not supported in ffloom. ${alternative}`, { code: "ERR_NOT_SUPPORTED" });
    this.name = "NotSupportedError";
    this.method = method;
    this.alternative = alternative;
  }
}

/** The last stderr lines that are not indented details or "[component @ 0x...]" logs. */
function lastMessages(stderr: string): string {
  const lines = stderr.split(/\r\n|\r|\n/).filter((l) => l.trim());
  let start = lines.length;
  while (start > 0 && !/^[ [\t]/.test(lines[start - 1])) start -= 1;
  const tail = lines.slice(start);
  return (tail.length ? tail : lines.slice(-3)).join("\n");
}

export function killedError(signal: NodeJS.Signals, stderr: string): FfloomError {
  return new FfloomError(`ffmpeg was killed with signal ${signal}`, {
    code: "ERR_FFMPEG_KILLED",
    stderr,
    signal,
  });
}

export function exitError(exitCode: number | null, stderr: string): FfloomError {
  let message = `ffmpeg exited with code ${exitCode}: ${lastMessages(stderr)}`;
  if (/muxer does not support non[- ]seekable output/i.test(stderr)) {
    message +=
      "\nHint: MP4 can only be written to a stream when fragmented. " +
      "Add .outputOptions('-movflags', 'frag_keyframe+empty_moov').";
  }
  return new FfloomError(message, { code: "ERR_FFMPEG_EXIT", stderr, exitCode });
}
