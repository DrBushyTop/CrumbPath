// ---------------------------------------------------------------------------
// parseWalkthroughJson – validate raw JSON and return a strongly typed
// Walkthrough or throw with actionable error messages.
//
// Task 1.2 – JSON schema validation at load time.
// Spec: docs/walkthrough-extension/walkthrough-format.md#L20
//       docs/walkthrough-extension/verification-plan.md#L35
// ---------------------------------------------------------------------------

import { z } from "zod"
import { WalkthroughSchema } from "./schema.js"
import type { Walkthrough } from "./types.js"

// ---------------------------------------------------------------------------
// Error formatting
// ---------------------------------------------------------------------------

/** A single validation issue with path and human-readable message. */
export interface ValidationIssue {
  /** JSON path to the invalid value (e.g. "nodes[0].range.start.line"). */
  path: string
  /** What went wrong (expected vs received). */
  message: string
}

/**
 * Thrown when walkthrough JSON fails schema validation.
 * Contains structured issues **and** a human-readable summary.
 */
export class WalkthroughValidationError extends Error {
  /** Structured per-field issues. */
  readonly issues: readonly ValidationIssue[]
  /** Original file name, if known. */
  readonly fileName: string | undefined

  constructor(issues: readonly ValidationIssue[], fileName?: string) {
    const header = fileName
      ? `Invalid walkthrough file "${fileName}"`
      : "Invalid walkthrough JSON"

    const details = issues
      .map((i) => `  • ${i.path}: ${i.message}`)
      .join("\n")

    super(`${header} (${issues.length} error${issues.length === 1 ? "" : "s"}):\n${details}`)

    this.name = "WalkthroughValidationError"
    this.issues = issues
    this.fileName = fileName
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Convert a Zod issue path array to a dotted JSON-path string. */
function formatPath(segments: PropertyKey[]): string {
  if (segments.length === 0) return "(root)"
  return segments
    .map((s, i) =>
      typeof s === "number"
        ? `[${s}]`
        : i === 0
          ? String(s)
          : `.${String(s)}`,
    )
    .join("")
}

/** Map a ZodError into our flat ValidationIssue list. */
function mapZodError(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: formatPath(issue.path),
    message: issue.message,
  }))
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Parse and validate raw (untrusted) data as a Walkthrough.
 *
 * @param raw     - The value to validate (typically `JSON.parse(...)` output).
 * @param fileName - Optional file name for better error messages.
 * @returns A strongly typed {@link Walkthrough}.
 * @throws {WalkthroughValidationError} with actionable per-field messages.
 *
 * @example
 * ```ts
 * const wt = parseWalkthroughJson(JSON.parse(text), "auth-flow.json");
 * ```
 */
export function parseWalkthroughJson(raw: unknown, fileName?: string): Walkthrough {
  const result = WalkthroughSchema.safeParse(raw)
  if (result.success) {
    // The inferred Zod type is structurally identical to Walkthrough.
    return result.data as Walkthrough
  }
  throw new WalkthroughValidationError(mapZodError(result.error), fileName)
}
