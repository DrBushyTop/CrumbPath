// ---------------------------------------------------------------------------
// Fallback mode detection – determines whether a walkthrough session should
// operate in "heuristic analysis" mode.
//
// Plan §7 – Tooling-Missing Fallback (A2/B1/C1)
// Spec: docs/walkthrough-extension/extension-architecture.md#L132
//       docs/walkthrough-extension/open-questions.md#L114
//       docs/walkthrough-extension/verification-plan.md#L99
//
// A walkthrough is in fallback mode when:
//   1. It contains at least one heuristic-only edge with confidence "low", OR
//   2. Required language services are unavailable for any of its languages.
//
// When in fallback mode:
//   - The viewer shows a persistent "Heuristic analysis" banner.
//   - Heuristic edges are rendered but excluded from drift/reanalysis
//     (enforced by reanalysis.ts `isHeuristicEdge`).
// ---------------------------------------------------------------------------

import type { Walkthrough, WalkthroughEdge } from "./types.js"
import { isHeuristicEdge } from "./reanalysis.js"

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Reason why fallback mode was activated. */
export type FallbackReason =
  | "heuristic_edges"
  | "missing_language_services"

/** Result of fallback mode detection. */
export interface FallbackDetection {
  /** Whether the session should operate in fallback mode. */
  fallbackMode: boolean
  /** Why fallback mode was activated (empty when not in fallback). */
  reasons: FallbackReason[]
  /** IDs of heuristic-only edges with low confidence. */
  heuristicEdgeIds: string[]
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Check if an edge is a low-confidence heuristic-only edge.
 *
 * An edge qualifies when:
 *   - It is heuristic-only (no callsite/symbolResolution evidence), AND
 *   - Its heuristic confidence is "low".
 */
export function isLowConfidenceHeuristicEdge(edge: WalkthroughEdge): boolean {
  if (!isHeuristicEdge(edge)) return false
  return edge.evidence?.heuristic?.confidence === "low"
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Detect whether a walkthrough should run in fallback (heuristic) mode.
 *
 * Deterministic: based purely on the walkthrough JSON content.
 * Language-service availability is an optional external signal that callers
 * can supply; when not provided, detection relies solely on the presence
 * of heuristic edges.
 *
 * @param walkthrough  – The parsed walkthrough.
 * @param languageServicesAvailable – Optional override: `false` means the
 *   required language services are known to be unavailable.
 */
export function detectFallbackMode(
  walkthrough: Walkthrough,
  languageServicesAvailable?: boolean,
): FallbackDetection {
  const reasons: FallbackReason[] = []
  const heuristicEdgeIds: string[] = []

  // --- Check 1: heuristic-only edges with low confidence ---
  for (const edge of walkthrough.edges) {
    if (isLowConfidenceHeuristicEdge(edge)) {
      const edgeId = edge.id ?? `${edge.from}->${edge.to}`
      heuristicEdgeIds.push(edgeId)
    }
  }

  if (heuristicEdgeIds.length > 0) {
    reasons.push("heuristic_edges")
  }

  // --- Check 2: language services unavailable ---
  if (languageServicesAvailable === false) {
    reasons.push("missing_language_services")
  }

  return {
    fallbackMode: reasons.length > 0,
    reasons,
    heuristicEdgeIds,
  }
}
