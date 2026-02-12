// ---------------------------------------------------------------------------
// Stable text hashing utility for drift detection.
//
// Uses Node's built-in crypto for a deterministic SHA-256 hex digest.
// The normalise step strips whitespace variance so that formatting-only
// changes don't produce false positives.
// ---------------------------------------------------------------------------

import { createHash } from "node:crypto"

/**
 * Normalise source text for comparison:
 * - collapse runs of whitespace to a single space
 * - trim leading/trailing whitespace
 *
 * This matches the "whitespace-insensitive" contract from the spec
 * (fingerprint.textHash).
 */
export function normaliseText(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

/**
 * Compute a stable SHA-256 hex hash of the given text.
 * The text is normalised before hashing (whitespace-insensitive).
 */
export function stableHash(text: string): string {
  return createHash("sha256").update(normaliseText(text)).digest("hex")
}

/**
 * Compute a stable hash from a set of values (e.g. edge identifiers).
 * Values are sorted before hashing for order-independence.
 */
export function stableSetHash(values: string[]): string {
  const sorted = [...values].sort()
  return createHash("sha256").update(sorted.join("\0")).digest("hex")
}
