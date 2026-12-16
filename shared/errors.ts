import { z } from "zod";

// Fixed error codes; the UI shows exactly one state per code.
export const ERROR_CODES = [
  "NOT_CONFIGURED",
  "EXE_INVALID",
  "VERSION_UNSUPPORTED",
  "DISCOVER_UNSUPPORTED",
  "WORKSPACE_INVALID",
  "INPUT_INVALID",
  "TIMEOUT",
  "OUTPUT_TOO_LARGE",
  "EXPORT_FAILED",
  "BAD_JSON",
  "SCHEMA_MISMATCH",
  "BUSY",
] as const;

export const ErrorCode = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCode>;

// Why EXE_INVALID was returned. A closed set: never a path, user name, id or filesystem error text.
export const EXE_REASONS = [
  "BAD_PATH",
  "WRONG_NAME",
  "NOT_FILE_OR_MISSING",
  "WRONG_OWNER",
  "OWNER_UNKNOWN",
  "FILE_WRITABLE",
  "UNTRUSTED_DIRECTORY",
  "INSIDE_WORKSPACE",
  "WILL_NOT_START",
] as const;

export const ExeReason = z.enum(EXE_REASONS);
export type ExeReason = z.infer<typeof ExeReason>;
