/**
 * Error codes map to stable CLI exit codes. Agents can branch on either the
 * `code` string in JSON output or the process exit code.
 */
export const ExitCode = {
  Ok: 0,
  General: 1,
  Usage: 2,
  NotFound: 3,
  Network: 4,
  Partial: 5,
} as const;

export type ErrorCode =
  | 'USAGE'
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'INVALID_SOURCE'
  | 'UNSAFE_PATH'
  | 'NETWORK'
  | 'GIT'
  | 'INDEX'
  | 'STORAGE'
  | 'MISSING_TOOL'
  | 'CLIP'
  | 'RENDER'
  | 'INTERNAL';

const exitCodes: Record<ErrorCode, number> = {
  USAGE: ExitCode.Usage,
  NOT_FOUND: ExitCode.NotFound,
  ALREADY_EXISTS: ExitCode.Usage,
  INVALID_SOURCE: ExitCode.Usage,
  UNSAFE_PATH: ExitCode.Usage,
  NETWORK: ExitCode.Network,
  GIT: ExitCode.Network,
  INDEX: ExitCode.General,
  STORAGE: ExitCode.General,
  MISSING_TOOL: ExitCode.General,
  CLIP: ExitCode.General,
  RENDER: ExitCode.General,
  INTERNAL: ExitCode.General,
};

export class MotifError extends Error {
  readonly code: ErrorCode;
  readonly hint?: string;

  constructor(code: ErrorCode, message: string, options: { hint?: string; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'MotifError';
    this.code = code;
    this.hint = options.hint;
  }

  get exitCode(): number {
    return exitCodes[this.code];
  }
}

export function toMotifError(error: unknown): MotifError {
  if (error instanceof MotifError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new MotifError('INTERNAL', message, { cause: error });
}
