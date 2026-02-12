// ---------------------------------------------------------------------------
// Unit tests: fallback mode detection (Layer 1)
// Spec: docs/walkthrough-extension/verification-plan.md#L99
//       docs/walkthrough-extension/open-questions.md#L114
//
// Tests detectFallbackMode and isLowConfidenceHeuristicEdge with synthetic
// walkthroughs containing heuristic / non-heuristic edges.
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import {
  detectFallbackMode,
  isLowConfidenceHeuristicEdge,
} from "../../walkthrough/fallback.js"
import type { Walkthrough, WalkthroughEdge } from "../../walkthrough/types.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Create a minimal walkthrough with given edges. */
function makeWalkthrough(edges: WalkthroughEdge[]): Walkthrough {
  return {
    version: "1",
    createdAt: "2025-01-15T10:00:00Z",
    createdBy: { tool: "test" },
    prompt: "test",
    nodes: [
      { id: "a", kind: "function", label: "a" },
      { id: "b", kind: "function", label: "b" },
      { id: "c", kind: "function", label: "c" },
    ],
    edges,
    steps: [{ id: "s1", title: "Step 1", nodeIds: ["a"], narrationMd: "test" }],
  }
}

/** A callsite-evidenced (non-heuristic) edge. */
function callsiteEdge(from: string, to: string): WalkthroughEdge {
  return {
    id: `${from}-${to}`,
    from,
    to,
    type: "calls",
    evidence: {
      callsite: {
        file: `src/${from}.ts`,
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } },
      },
    },
  }
}

/** A heuristic-only edge with low confidence. */
function heuristicLowEdge(from: string, to: string): WalkthroughEdge {
  return {
    id: `${from}-${to}-heuristic`,
    from,
    to,
    type: "calls",
    evidence: {
      heuristic: { ruleId: "naming-convention", confidence: "low" },
    },
  }
}

/** A heuristic-only edge with medium confidence. */
function heuristicMediumEdge(from: string, to: string): WalkthroughEdge {
  return {
    id: `${from}-${to}-heuristic-med`,
    from,
    to,
    type: "calls",
    evidence: {
      heuristic: { ruleId: "naming-convention", confidence: "medium" },
    },
  }
}

/** A hybrid edge: has both callsite and heuristic evidence. */
function hybridEdge(from: string, to: string): WalkthroughEdge {
  return {
    id: `${from}-${to}-hybrid`,
    from,
    to,
    type: "calls",
    evidence: {
      callsite: {
        file: `src/${from}.ts`,
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } },
      },
      heuristic: { ruleId: "naming-convention", confidence: "low" },
    },
  }
}

// ---------------------------------------------------------------------------
// isLowConfidenceHeuristicEdge
// ---------------------------------------------------------------------------

describe("isLowConfidenceHeuristicEdge", () => {
  it("returns true for heuristic-only edge with low confidence", () => {
    expect(isLowConfidenceHeuristicEdge(heuristicLowEdge("a", "b"))).toBe(true)
  })

  it("returns false for heuristic-only edge with medium confidence", () => {
    expect(isLowConfidenceHeuristicEdge(heuristicMediumEdge("a", "b"))).toBe(false)
  })

  it("returns false for callsite edge", () => {
    expect(isLowConfidenceHeuristicEdge(callsiteEdge("a", "b"))).toBe(false)
  })

  it("returns false for hybrid edge (has callsite + heuristic)", () => {
    expect(isLowConfidenceHeuristicEdge(hybridEdge("a", "b"))).toBe(false)
  })

  it("returns false for edge with no evidence", () => {
    const edge: WalkthroughEdge = { from: "a", to: "b", type: "calls" }
    expect(isLowConfidenceHeuristicEdge(edge)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// detectFallbackMode
// ---------------------------------------------------------------------------

describe("detectFallbackMode", () => {
  it("returns fallbackMode=false when no heuristic edges", () => {
    const wt = makeWalkthrough([callsiteEdge("a", "b")])
    const result = detectFallbackMode(wt)

    expect(result.fallbackMode).toBe(false)
    expect(result.reasons).toHaveLength(0)
    expect(result.heuristicEdgeIds).toHaveLength(0)
  })

  it("returns fallbackMode=true when walkthrough contains low-confidence heuristic edge", () => {
    const wt = makeWalkthrough([
      callsiteEdge("a", "b"),
      heuristicLowEdge("a", "c"),
    ])
    const result = detectFallbackMode(wt)

    expect(result.fallbackMode).toBe(true)
    expect(result.reasons).toContain("heuristic_edges")
    expect(result.heuristicEdgeIds).toHaveLength(1)
    expect(result.heuristicEdgeIds[0]).toBe("a-c-heuristic")
  })

  it("does not trigger for medium-confidence heuristic edge", () => {
    const wt = makeWalkthrough([
      callsiteEdge("a", "b"),
      heuristicMediumEdge("a", "c"),
    ])
    const result = detectFallbackMode(wt)

    expect(result.fallbackMode).toBe(false)
    expect(result.reasons).toHaveLength(0)
  })

  it("does not trigger for hybrid edges (callsite + heuristic)", () => {
    const wt = makeWalkthrough([hybridEdge("a", "b")])
    const result = detectFallbackMode(wt)

    expect(result.fallbackMode).toBe(false)
  })

  it("returns fallbackMode=true when language services are unavailable", () => {
    const wt = makeWalkthrough([callsiteEdge("a", "b")])
    const result = detectFallbackMode(wt, false)

    expect(result.fallbackMode).toBe(true)
    expect(result.reasons).toContain("missing_language_services")
    expect(result.heuristicEdgeIds).toHaveLength(0)
  })

  it("reports both reasons when heuristic edges + missing services", () => {
    const wt = makeWalkthrough([heuristicLowEdge("a", "b")])
    const result = detectFallbackMode(wt, false)

    expect(result.fallbackMode).toBe(true)
    expect(result.reasons).toContain("heuristic_edges")
    expect(result.reasons).toContain("missing_language_services")
    expect(result.reasons).toHaveLength(2)
  })

  it("uses edge.id when available, falls back to from->to for IDs", () => {
    const edgeWithId = heuristicLowEdge("a", "b")
    edgeWithId.id = "custom-id"

    const edgeWithoutId: WalkthroughEdge = {
      from: "b",
      to: "c",
      type: "calls",
      evidence: {
        heuristic: { ruleId: "test", confidence: "low" },
      },
    }

    const wt = makeWalkthrough([edgeWithId, edgeWithoutId])
    const result = detectFallbackMode(wt)

    expect(result.heuristicEdgeIds).toContain("custom-id")
    expect(result.heuristicEdgeIds).toContain("b->c")
  })

  it("handles walkthrough with no edges", () => {
    const wt = makeWalkthrough([])
    const result = detectFallbackMode(wt)

    expect(result.fallbackMode).toBe(false)
    expect(result.heuristicEdgeIds).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Confirm heuristic edges excluded from reanalysis (cross-module assertion)
// ---------------------------------------------------------------------------

describe("heuristic edges excluded from drift/reanalysis", () => {
  it("isHeuristicEdge returns true for heuristic-only edges (imported from reanalysis)", async () => {
    const { isHeuristicEdge } = await import("../../walkthrough/reanalysis.js")

    const hEdge = heuristicLowEdge("a", "b")
    expect(isHeuristicEdge(hEdge)).toBe(true)

    const cEdge = callsiteEdge("a", "b")
    expect(isHeuristicEdge(cEdge)).toBe(false)

    // Hybrid edge is NOT heuristic-only
    const hyEdge = hybridEdge("a", "b")
    expect(isHeuristicEdge(hyEdge)).toBe(false)
  })
})
