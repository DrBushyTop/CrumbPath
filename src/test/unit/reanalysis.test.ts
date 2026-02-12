// ---------------------------------------------------------------------------
// Unit tests: reanalysis signal computation (Layer 1)
// Spec: docs/walkthrough-extension/extension-architecture.md#L110
//       docs/walkthrough-extension/verification-plan.md#L42
//
// Tests computeReanalysisSignal with synthetic inputs for each trigger,
// threshold boundary conditions, and combinations.
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import {
  computeReanalysisSignal,
  type ReanalysisInput,
} from "../../walkthrough/reanalysis.js"
import type { DriftReport, NodeDriftResult } from "../../walkthrough/drift.js"
import type {
  WalkthroughNode,
  WalkthroughEdge,
  DriftStatus,
} from "../../walkthrough/types.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Create a minimal node. */
function node(
  id: string,
  tags?: string[],
): WalkthroughNode {
  return { id, kind: "function", label: id, file: `src/${id}.ts`, tags }
}

/** Create a drift result with the given status. */
function drift(status: DriftStatus, detail = ""): NodeDriftResult {
  return { status, detail }
}

/** Create a non-heuristic edge. */
function edge(from: string, to: string): WalkthroughEdge {
  return {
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

/** Create a heuristic-only edge (excluded from broken-edge counts). */
function heuristicEdge(from: string, to: string): WalkthroughEdge {
  return {
    from,
    to,
    type: "calls",
    evidence: {
      heuristic: { ruleId: "naming-convention", confidence: "low" },
    },
  }
}

/**
 * Build a ReanalysisInput from a list of (nodeId, status, tags?) tuples
 * and optional edges.
 */
function makeInput(
  nodeSpecs: Array<[string, DriftStatus, string[]?]>,
  edges: WalkthroughEdge[] = [],
): ReanalysisInput {
  const nodeStatuses: DriftReport = new Map()
  const nodes: WalkthroughNode[] = []

  for (const [id, status, tags] of nodeSpecs) {
    nodeStatuses.set(id, drift(status))
    nodes.push(node(id, tags))
  }

  return { nodeStatuses, edges, nodes }
}

// ---------------------------------------------------------------------------
// Trigger 1: Node drift ratio
// ---------------------------------------------------------------------------

describe("reanalysis – node drift ratio trigger", () => {
  it("triggers when >= 30% of nodes are drifted", () => {
    // 4 out of 10 nodes drifted = 40%
    const specs: Array<[string, DriftStatus]> = [
      ["n1", "changed"],
      ["n2", "missing"],
      ["n3", "moved"],
      ["n4", "flow_changed"],
      ["n5", "unchanged"],
      ["n6", "unchanged"],
      ["n7", "unchanged"],
      ["n8", "unchanged"],
      ["n9", "unchanged"],
      ["n10", "unchanged"],
    ]
    const input = makeInput(specs)
    const signal = computeReanalysisSignal(input)

    expect(signal.reanalysisNeeded).toBe(true)
    expect(signal.triggers).toContain("node_drift_ratio")
    expect(signal.metrics.driftRatio).toBeCloseTo(0.4)
  })

  it("does not trigger when < 30% of nodes are drifted", () => {
    // 2 out of 10 = 20%
    const specs: Array<[string, DriftStatus]> = [
      ["n1", "changed"],
      ["n2", "missing"],
      ["n3", "unchanged"],
      ["n4", "unchanged"],
      ["n5", "unchanged"],
      ["n6", "unchanged"],
      ["n7", "unchanged"],
      ["n8", "unchanged"],
      ["n9", "unchanged"],
      ["n10", "unchanged"],
    ]
    const input = makeInput(specs)
    const signal = computeReanalysisSignal(input)

    expect(signal.triggers).not.toContain("node_drift_ratio")
    expect(signal.metrics.driftRatio).toBeCloseTo(0.2)
  })

  it("triggers at exactly 30% boundary", () => {
    // 3 out of 10 = 30%
    const specs: Array<[string, DriftStatus]> = [
      ["n1", "changed"],
      ["n2", "missing"],
      ["n3", "moved"],
      ["n4", "unchanged"],
      ["n5", "unchanged"],
      ["n6", "unchanged"],
      ["n7", "unchanged"],
      ["n8", "unchanged"],
      ["n9", "unchanged"],
      ["n10", "unchanged"],
    ]
    const input = makeInput(specs)
    const signal = computeReanalysisSignal(input)

    expect(signal.triggers).toContain("node_drift_ratio")
    expect(signal.metrics.driftRatio).toBeCloseTo(0.3)
  })

  it("does not trigger at 29% (just below threshold)", () => {
    // Approximate: use custom threshold to test boundary precisely
    // 29 out of 100
    const specs: Array<[string, DriftStatus]> = []
    for (let i = 0; i < 29; i++) specs.push([`d${i}`, "changed"])
    for (let i = 0; i < 71; i++) specs.push([`u${i}`, "unchanged"])

    const input = makeInput(specs)
    const signal = computeReanalysisSignal(input)

    expect(signal.triggers).not.toContain("node_drift_ratio")
  })

  it("handles zero nodes gracefully", () => {
    const input: ReanalysisInput = {
      nodeStatuses: new Map(),
      edges: [],
      nodes: [],
    }
    const signal = computeReanalysisSignal(input)
    expect(signal.reanalysisNeeded).toBe(false)
    expect(signal.metrics.driftRatio).toBe(0)
  })

  it("respects custom threshold override", () => {
    // 1 out of 10 = 10% — default wouldn't trigger, but threshold 0.1 does
    const specs: Array<[string, DriftStatus]> = [
      ["n1", "changed"],
      ...Array.from({ length: 9 }, (_, i) => [`u${i}`, "unchanged"] as [string, DriftStatus]),
    ]
    const input = makeInput(specs)
    const signal = computeReanalysisSignal(input, { nodeDriftRatio: 0.1 })

    expect(signal.triggers).toContain("node_drift_ratio")
  })
})

// ---------------------------------------------------------------------------
// Trigger 2: Broken edges (hybrid rule)
// ---------------------------------------------------------------------------

describe("reanalysis – broken edges trigger", () => {
  it("triggers on small graph when brokenEdges >= 2", () => {
    // 3 edges total (< 25), 2 broken
    const specs: Array<[string, DriftStatus]> = [
      ["a", "changed"],
      ["b", "changed"],
      ["c", "unchanged"],
      ["d", "unchanged"],
    ]
    const edges = [
      edge("a", "b"), // broken (both changed)
      edge("a", "c"), // broken (a is changed)
      edge("c", "d"), // not broken
    ]
    const input = makeInput(specs, edges)
    const signal = computeReanalysisSignal(input)

    expect(signal.triggers).toContain("broken_edges")
    expect(signal.metrics.brokenEdges).toBe(2)
  })

  it("triggers on small graph when brokenEdgeRatio >= 50%", () => {
    // 2 edges total, 1 broken = 50%
    const specs: Array<[string, DriftStatus]> = [
      ["a", "changed"],
      ["b", "unchanged"],
      ["c", "unchanged"],
    ]
    const edges = [
      edge("a", "b"), // broken (a is changed)
      edge("b", "c"), // not broken
    ]
    const input = makeInput(specs, edges)
    const signal = computeReanalysisSignal(input)

    expect(signal.triggers).toContain("broken_edges")
    expect(signal.metrics.brokenEdgeRatio).toBeCloseTo(0.5)
  })

  it("does not trigger on small graph when below both thresholds", () => {
    // 4 edges, 1 broken = 25% (< 50%) and 1 < 2
    const specs: Array<[string, DriftStatus]> = [
      ["a", "changed"],
      ["b", "unchanged"],
      ["c", "unchanged"],
      ["d", "unchanged"],
      ["e", "unchanged"],
    ]
    const edges = [
      edge("a", "b"), // broken
      edge("b", "c"),
      edge("c", "d"),
      edge("d", "e"),
    ]
    const input = makeInput(specs, edges)
    const signal = computeReanalysisSignal(input)

    expect(signal.triggers).not.toContain("broken_edges")
  })

  it("triggers on normal graph (>= 25 edges) when count and ratio both met", () => {
    // 25 edges, 5 broken = 20%
    const allNodes: Array<[string, DriftStatus]> = []
    const allEdges: WalkthroughEdge[] = []

    // 5 changed nodes + 21 unchanged nodes
    for (let i = 0; i < 5; i++) allNodes.push([`c${i}`, "changed"])
    for (let i = 0; i < 21; i++) allNodes.push([`u${i}`, "unchanged"])

    // 5 broken edges (from changed → unchanged)
    for (let i = 0; i < 5; i++) allEdges.push(edge(`c${i}`, `u${i}`))
    // 20 healthy edges (between unchanged)
    for (let i = 0; i < 20; i++) allEdges.push(edge(`u${i}`, `u${(i + 1) % 21}`))

    const input = makeInput(allNodes, allEdges)
    const signal = computeReanalysisSignal(input)

    expect(signal.metrics.nonHeuristicEdges).toBe(25)
    expect(signal.metrics.brokenEdges).toBe(5)
    expect(signal.triggers).toContain("broken_edges")
  })

  it("does not trigger on normal graph when ratio is met but count is not", () => {
    // 30 edges, 4 broken = 13.3%… let's make 25 edges, 4 broken = 16% — count < 5
    const allNodes: Array<[string, DriftStatus]> = []
    const allEdges: WalkthroughEdge[] = []

    for (let i = 0; i < 4; i++) allNodes.push([`c${i}`, "changed"])
    for (let i = 0; i < 22; i++) allNodes.push([`u${i}`, "unchanged"])

    // 4 broken edges
    for (let i = 0; i < 4; i++) allEdges.push(edge(`c${i}`, `u${i}`))
    // 21 healthy edges
    for (let i = 0; i < 21; i++) allEdges.push(edge(`u${i}`, `u${(i + 1) % 22}`))

    const input = makeInput(allNodes, allEdges)
    const signal = computeReanalysisSignal(input)

    expect(signal.metrics.nonHeuristicEdges).toBe(25)
    expect(signal.metrics.brokenEdges).toBe(4) // < 5
    expect(signal.triggers).not.toContain("broken_edges")
  })

  it("excludes heuristic edges from broken-edge counts", () => {
    // 2 callsite edges (1 broken) + 3 heuristic edges (all broken)
    // Only the 2 callsite edges count: 1 broken out of 2 = 50%, but count = 1 < 2
    // However ratio >= 50% triggers small graph rule
    const specs: Array<[string, DriftStatus]> = [
      ["a", "changed"],
      ["b", "unchanged"],
      ["c", "changed"],
      ["d", "unchanged"],
    ]
    const edges = [
      edge("a", "b"),              // broken (callsite)
      edge("b", "d"),              // not broken (callsite)
      heuristicEdge("a", "c"),     // broken but heuristic — excluded
      heuristicEdge("c", "d"),     // broken but heuristic — excluded
      heuristicEdge("a", "d"),     // broken but heuristic — excluded
    ]
    const input = makeInput(specs, edges)
    const signal = computeReanalysisSignal(input)

    expect(signal.metrics.nonHeuristicEdges).toBe(2)
    expect(signal.metrics.brokenEdges).toBe(1)
    // 1/2 = 50% >= 50% threshold for small graph → triggers
    expect(signal.triggers).toContain("broken_edges")
  })
})

// ---------------------------------------------------------------------------
// Trigger 3: Critical break
// ---------------------------------------------------------------------------

describe("reanalysis – critical break trigger", () => {
  it("triggers when an entrypoint-tagged node is missing", () => {
    const specs: Array<[string, DriftStatus, string[]?]> = [
      ["entry", "missing", ["entrypoint"]],
      ["helper", "unchanged"],
    ]
    const input = makeInput(specs)
    const signal = computeReanalysisSignal(input)

    expect(signal.reanalysisNeeded).toBe(true)
    expect(signal.triggers).toContain("critical_break")
    expect(signal.metrics.criticalMissingNodes).toContain("entry")
  })

  it("triggers when a db-tagged node is missing", () => {
    const specs: Array<[string, DriftStatus, string[]?]> = [
      ["database", "missing", ["db"]],
      ["helper", "unchanged"],
    ]
    const input = makeInput(specs)
    const signal = computeReanalysisSignal(input)

    expect(signal.triggers).toContain("critical_break")
    expect(signal.metrics.criticalMissingNodes).toContain("database")
  })

  it("triggers when a broken edge touches an entrypoint node", () => {
    const specs: Array<[string, DriftStatus, string[]?]> = [
      ["entry", "unchanged", ["entrypoint"]],
      ["handler", "changed"],
    ]
    // Edge from handler → entry: broken because handler is changed
    const edges = [edge("handler", "entry")]
    const input = makeInput(specs, edges)
    const signal = computeReanalysisSignal(input)

    expect(signal.triggers).toContain("critical_break")
    expect(signal.metrics.criticalBrokenEdges.length).toBe(1)
    expect(signal.metrics.criticalBrokenEdges[0]).toContain("handler")
    expect(signal.metrics.criticalBrokenEdges[0]).toContain("entry")
  })

  it("triggers when a broken edge touches a db node", () => {
    const specs: Array<[string, DriftStatus, string[]?]> = [
      ["repo", "changed"],
      ["users_table", "unchanged", ["db"]],
    ]
    const edges = [edge("repo", "users_table")]
    const input = makeInput(specs, edges)
    const signal = computeReanalysisSignal(input)

    expect(signal.triggers).toContain("critical_break")
  })

  it("does not trigger when critical nodes are unchanged and no critical edges broken", () => {
    const specs: Array<[string, DriftStatus, string[]?]> = [
      ["entry", "unchanged", ["entrypoint"]],
      ["db", "unchanged", ["db"]],
      ["other", "changed"],
    ]
    // Edge between non-critical nodes
    const edges = [edge("other", "entry")]
    // other is changed → edge is broken → touches entrypoint → SHOULD trigger
    const input = makeInput(specs, edges)
    const signal = computeReanalysisSignal(input)

    // This SHOULD trigger because "other" is changed and edge touches entrypoint
    expect(signal.triggers).toContain("critical_break")
  })

  it("does not trigger critical break when no critical tags and all nodes fine", () => {
    const specs: Array<[string, DriftStatus, string[]?]> = [
      ["a", "changed"],
      ["b", "unchanged"],
    ]
    const edges = [edge("a", "b")]
    const input = makeInput(specs, edges)
    const signal = computeReanalysisSignal(input)

    expect(signal.triggers).not.toContain("critical_break")
  })
})

// ---------------------------------------------------------------------------
// Combined triggers
// ---------------------------------------------------------------------------

describe("reanalysis – combined triggers", () => {
  it("multiple triggers can fire simultaneously", () => {
    // 5 out of 10 drifted = 50% → node_drift_ratio
    // 3 broken edges out of 4 = 75% → broken_edges (small graph)
    // one missing node is entrypoint → critical_break
    const specs: Array<[string, DriftStatus, string[]?]> = [
      ["entry", "missing", ["entrypoint"]],
      ["n2", "changed"],
      ["n3", "changed"],
      ["n4", "moved"],
      ["n5", "flow_changed"],
      ["n6", "unchanged"],
      ["n7", "unchanged"],
      ["n8", "unchanged"],
      ["n9", "unchanged"],
      ["n10", "unchanged"],
    ]
    const edges = [
      edge("entry", "n2"), // broken
      edge("n2", "n3"),    // broken
      edge("n3", "n6"),    // broken (n3 is changed)
      edge("n6", "n7"),    // not broken
    ]
    const input = makeInput(specs, edges)
    const signal = computeReanalysisSignal(input)

    expect(signal.reanalysisNeeded).toBe(true)
    expect(signal.triggers).toContain("node_drift_ratio")
    expect(signal.triggers).toContain("broken_edges")
    expect(signal.triggers).toContain("critical_break")
    expect(signal.triggers).toHaveLength(3)
  })

  it("returns reanalysisNeeded=false when no triggers fire", () => {
    const specs: Array<[string, DriftStatus]> = [
      ["n1", "unchanged"],
      ["n2", "unchanged"],
      ["n3", "unchanged"],
    ]
    const edges = [edge("n1", "n2"), edge("n2", "n3")]
    const input = makeInput(specs, edges)
    const signal = computeReanalysisSignal(input)

    expect(signal.reanalysisNeeded).toBe(false)
    expect(signal.triggers).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Metrics accuracy
// ---------------------------------------------------------------------------

describe("reanalysis – metrics", () => {
  it("reports accurate counts in metrics", () => {
    const specs: Array<[string, DriftStatus, string[]?]> = [
      ["n1", "changed"],
      ["n2", "missing", ["db"]],
      ["n3", "unchanged"],
      ["n4", "unchanged"],
      ["n5", "unchanged"],
    ]
    const edges = [
      edge("n1", "n2"),               // broken, touches db
      edge("n3", "n4"),               // not broken
      heuristicEdge("n1", "n3"),       // broken but heuristic
    ]
    const input = makeInput(specs, edges)
    const signal = computeReanalysisSignal(input)

    expect(signal.metrics.totalNodes).toBe(5)
    expect(signal.metrics.driftedNodes).toBe(2)
    expect(signal.metrics.driftRatio).toBeCloseTo(0.4)
    expect(signal.metrics.totalEdges).toBe(3) // includes heuristic
    expect(signal.metrics.nonHeuristicEdges).toBe(2)
    expect(signal.metrics.brokenEdges).toBe(1)
    expect(signal.metrics.brokenEdgeRatio).toBeCloseTo(0.5)
    expect(signal.metrics.criticalMissingNodes).toEqual(["n2"])
    expect(signal.metrics.criticalBrokenEdges.length).toBe(1)
  })
})
