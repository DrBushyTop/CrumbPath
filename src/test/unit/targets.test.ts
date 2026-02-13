// ---------------------------------------------------------------------------
// Unit tests: Target selection helpers
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L38
//
// Tests:
//   - Node primary target selection (definition > callsite > related)
//   - Edge callsite target selection (edgeId match > evidence > first callsite > fallback)
//   - Step focus ordering (focus.primaryNodeId, substeps, nodeIds fallback)
//   - Full walkthrough focus target ordering
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import {
  selectNodePrimaryTarget,
  selectEdgeCallsiteTarget,
  computeStepFocusTargets,
  computeAllFocusTargets,
  computeNodeNavigationOrder,
} from "../../navigator/targets.js"
import type {
  WalkthroughNode,
  WalkthroughEdge,
  WalkthroughStep,
  WalkthroughNodeTarget,
  Range,
} from "../../walkthrough/types.js"

// ---- Test helpers ---------------------------------------------------------

function mkRange(sl: number, sc: number, el: number, ec: number): Range {
  return { start: { line: sl, character: sc }, end: { line: el, character: ec } }
}

function mkNode(id: string, overrides: Partial<WalkthroughNode> = {}): WalkthroughNode {
  return {
    id,
    kind: "function",
    label: `Node ${id}`,
    file: `src/${id}.ts`,
    range: mkRange(0, 0, 10, 0),
    ...overrides,
  }
}

function mkDefinitionTarget(
  file: string,
  range: Range,
  overrides: Partial<Extract<WalkthroughNodeTarget, { type: "definition" }>> = {},
): WalkthroughNodeTarget {
  return { type: "definition", file, range, ...overrides }
}

function mkCallsiteTarget(
  file: string,
  range: Range,
  overrides: Partial<Extract<WalkthroughNodeTarget, { type: "callsite" }>> = {},
): WalkthroughNodeTarget {
  return { type: "callsite", file, range, ...overrides }
}

function mkRelatedTarget(
  file: string,
  range: Range,
  reason: string,
): WalkthroughNodeTarget {
  return { type: "related", file, range, reason }
}

// ===========================================================================
// Node primary target selection
// ===========================================================================

describe("selectNodePrimaryTarget", () => {
  it("returns definition target first when multiple target types exist", () => {
    const node = mkNode("a", {
      targets: [
        mkCallsiteTarget("src/caller.ts", mkRange(10, 0, 10, 20)),
        mkDefinitionTarget("src/a.ts", mkRange(5, 0, 15, 0)),
        mkRelatedTarget("src/util.ts", mkRange(1, 0, 3, 0), "used by"),
      ],
    })

    const result = selectNodePrimaryTarget(node)
    expect(result).toBeDefined()
    expect(result!.targetType).toBe("definition")
    expect(result!.file).toBe("src/a.ts")
    expect(result!.source).toBe("target")
  })

  it("returns callsite when no definition target exists", () => {
    const node = mkNode("b", {
      targets: [
        mkRelatedTarget("src/util.ts", mkRange(1, 0, 3, 0), "context"),
        mkCallsiteTarget("src/caller.ts", mkRange(10, 0, 10, 20)),
      ],
    })

    const result = selectNodePrimaryTarget(node)
    expect(result).toBeDefined()
    expect(result!.targetType).toBe("callsite")
  })

  it("returns related when it is the only target type", () => {
    const node = mkNode("c", {
      targets: [
        mkRelatedTarget("src/config.ts", mkRange(1, 0, 5, 0), "config reference"),
      ],
    })

    const result = selectNodePrimaryTarget(node)
    expect(result).toBeDefined()
    expect(result!.targetType).toBe("related")
  })

  it("respects preferType override — callsite preferred over definition", () => {
    const node = mkNode("d", {
      targets: [
        mkDefinitionTarget("src/d.ts", mkRange(5, 0, 15, 0)),
        mkCallsiteTarget("src/caller.ts", mkRange(10, 0, 10, 20)),
      ],
    })

    const result = selectNodePrimaryTarget(node, "callsite")
    expect(result).toBeDefined()
    expect(result!.targetType).toBe("callsite")
  })

  it("falls back to standard priority when preferType is not found", () => {
    const node = mkNode("e", {
      targets: [
        mkDefinitionTarget("src/e.ts", mkRange(5, 0, 15, 0)),
      ],
    })

    // Prefer callsite but none exists → fall back to definition
    const result = selectNodePrimaryTarget(node, "callsite")
    expect(result).toBeDefined()
    expect(result!.targetType).toBe("definition")
  })

  it("falls back to node.file + node.range when targets is absent", () => {
    const node = mkNode("f", {
      file: "src/fallback.ts",
      range: mkRange(20, 0, 30, 0),
      targets: undefined,
    })

    const result = selectNodePrimaryTarget(node)
    expect(result).toBeDefined()
    expect(result!.source).toBe("node-fallback")
    expect(result!.file).toBe("src/fallback.ts")
    expect(result!.range.start.line).toBe(20)
  })

  it("falls back to node.file + node.range when targets is empty", () => {
    const node = mkNode("g", {
      file: "src/g.ts",
      range: mkRange(1, 0, 5, 0),
      targets: [],
    })

    const result = selectNodePrimaryTarget(node)
    expect(result).toBeDefined()
    expect(result!.source).toBe("node-fallback")
  })

  it("returns undefined when node has no targets, file, or range", () => {
    const node = mkNode("h", {
      file: undefined,
      range: undefined,
      targets: undefined,
    })

    const result = selectNodePrimaryTarget(node)
    expect(result).toBeUndefined()
  })

  it("preserves edgeId on callsite targets", () => {
    const node = mkNode("i", {
      targets: [
        mkCallsiteTarget("src/i.ts", mkRange(10, 0, 10, 20), { edgeId: "edge-1" }),
      ],
    })

    const result = selectNodePrimaryTarget(node)
    expect(result).toBeDefined()
    expect(result!.edgeId).toBe("edge-1")
  })

  it("does not set edgeId for definition targets", () => {
    const node = mkNode("j", {
      targets: [mkDefinitionTarget("src/j.ts", mkRange(1, 0, 5, 0))],
    })

    const result = selectNodePrimaryTarget(node)
    expect(result).toBeDefined()
    expect(result!.edgeId).toBeUndefined()
  })
})

// ===========================================================================
// Edge callsite target selection
// ===========================================================================

describe("selectEdgeCallsiteTarget", () => {
  const nodes: WalkthroughNode[] = [
    mkNode("from", {
      targets: [
        mkDefinitionTarget("src/from.ts", mkRange(5, 0, 15, 0)),
        mkCallsiteTarget("src/from.ts", mkRange(20, 0, 20, 30), { edgeId: "e1" }),
        mkCallsiteTarget("src/from.ts", mkRange(40, 0, 40, 30)),
      ],
    }),
    mkNode("to", {
      targets: [
        mkDefinitionTarget("src/to.ts", mkRange(1, 0, 10, 0)),
      ],
    }),
  ]

  it("prefers callsite target matching edge.id", () => {
    const edge: WalkthroughEdge = {
      id: "e1",
      from: "from",
      to: "to",
      type: "calls",
    }

    const result = selectEdgeCallsiteTarget(edge, nodes)
    expect(result).toBeDefined()
    expect(result!.targetType).toBe("callsite")
    expect(result!.edgeId).toBe("e1")
    expect(result!.range.start.line).toBe(20)
  })

  it("falls back to edge.evidence.callsite when no edgeId match", () => {
    const edge: WalkthroughEdge = {
      id: "e-other",
      from: "from",
      to: "to",
      type: "calls",
      evidence: {
        callsite: {
          file: "src/evidence.ts",
          range: mkRange(100, 0, 100, 20),
          textSnippet: "from(to)",
        },
      },
    }

    const result = selectEdgeCallsiteTarget(edge, nodes)
    expect(result).toBeDefined()
    expect(result!.file).toBe("src/evidence.ts")
    expect(result!.range.start.line).toBe(100)
    expect(result!.targetType).toBe("callsite")
  })

  it("falls back to first callsite target from 'from' node when no edgeId and no evidence", () => {
    const edge: WalkthroughEdge = {
      from: "from",
      to: "to",
      type: "calls",
      // no id, no evidence
    }

    const result = selectEdgeCallsiteTarget(edge, nodes)
    expect(result).toBeDefined()
    expect(result!.targetType).toBe("callsite")
    // Should be the first callsite (edgeId "e1" is at line 20)
    expect(result!.range.start.line).toBe(20)
  })

  it("falls back to 'to' node primary target when 'from' node has no callsites", () => {
    const noCallsiteNodes: WalkthroughNode[] = [
      mkNode("from2", {
        targets: [
          mkDefinitionTarget("src/from2.ts", mkRange(5, 0, 15, 0)),
        ],
      }),
      mkNode("to2", {
        targets: [
          mkDefinitionTarget("src/to2.ts", mkRange(1, 0, 10, 0)),
        ],
      }),
    ]

    const edge: WalkthroughEdge = {
      from: "from2",
      to: "to2",
      type: "calls",
    }

    const result = selectEdgeCallsiteTarget(edge, noCallsiteNodes)
    expect(result).toBeDefined()
    expect(result!.nodeId).toBe("to2")
    expect(result!.targetType).toBe("definition")
  })

  it("returns undefined when no nodes match the edge", () => {
    const edge: WalkthroughEdge = {
      from: "missing-from",
      to: "missing-to",
      type: "calls",
    }

    const result = selectEdgeCallsiteTarget(edge, [])
    expect(result).toBeUndefined()
  })

  it("uses evidence.callsite even when edge has no id field", () => {
    const edge: WalkthroughEdge = {
      from: "unknown",
      to: "unknown",
      type: "calls",
      evidence: {
        callsite: {
          file: "src/somewhere.ts",
          range: mkRange(50, 0, 50, 30),
        },
      },
    }

    const result = selectEdgeCallsiteTarget(edge, [])
    expect(result).toBeDefined()
    expect(result!.file).toBe("src/somewhere.ts")
    expect(result!.nodeId).toBe("unknown") // uses edge.from as nodeId
  })
})

// ===========================================================================
// Step focus ordering
// ===========================================================================

describe("computeStepFocusTargets", () => {
  const allNodes: WalkthroughNode[] = [
    mkNode("alpha", {
      targets: [
        mkDefinitionTarget("src/alpha.ts", mkRange(1, 0, 10, 0)),
        mkCallsiteTarget("src/main.ts", mkRange(50, 0, 50, 20)),
      ],
    }),
    mkNode("beta", {
      targets: [
        mkDefinitionTarget("src/beta.ts", mkRange(5, 0, 15, 0)),
      ],
    }),
    mkNode("gamma", {
      targets: [
        mkCallsiteTarget("src/gamma-call.ts", mkRange(20, 0, 20, 30)),
      ],
    }),
    mkNode("delta", {
      file: "src/delta.ts",
      range: mkRange(0, 0, 5, 0),
      targets: undefined, // no targets — fallback
    }),
  ]

  it("uses step.focus.primaryNodeId as the first target", () => {
    const step: WalkthroughStep = {
      id: "s1",
      title: "Step 1",
      nodeIds: ["alpha", "beta"],
      narrationMd: "Step 1 narration",
      focus: { primaryNodeId: "beta" },
    }

    const targets = computeStepFocusTargets(step, allNodes)
    expect(targets.length).toBe(2)
    // First target is beta (the focus node)
    expect(targets[0].nodeId).toBe("beta")
    // Then alpha (remaining nodeIds)
    expect(targets[1].nodeId).toBe("alpha")
  })

  it("respects focus.mode=callsite when selecting primary target", () => {
    const step: WalkthroughStep = {
      id: "s2",
      title: "Step 2",
      nodeIds: ["alpha"],
      narrationMd: "Step 2 narration",
      focus: { primaryNodeId: "alpha", mode: "callsite" },
    }

    const targets = computeStepFocusTargets(step, allNodes)
    expect(targets.length).toBe(1)
    expect(targets[0].nodeId).toBe("alpha")
    expect(targets[0].targetType).toBe("callsite")
  })

  it("respects focus.mode=definition (default behaviour)", () => {
    const step: WalkthroughStep = {
      id: "s3",
      title: "Step 3",
      nodeIds: ["alpha"],
      narrationMd: "Step 3 narration",
      focus: { primaryNodeId: "alpha", mode: "definition" },
    }

    const targets = computeStepFocusTargets(step, allNodes)
    expect(targets[0].targetType).toBe("definition")
  })

  it("includes substeps in order between focus and remaining nodeIds", () => {
    const step: WalkthroughStep = {
      id: "s4",
      title: "Step 4",
      nodeIds: ["alpha", "beta", "gamma", "delta"],
      narrationMd: "Step 4 narration",
      focus: { primaryNodeId: "alpha" },
      substeps: [
        { nodeId: "gamma", preferTargetType: "callsite" },
        { nodeId: "beta" },
      ],
    }

    const targets = computeStepFocusTargets(step, allNodes)
    // Order: alpha (focus), gamma (substep 1), beta (substep 2), delta (remaining nodeIds)
    expect(targets.map((t) => t.nodeId)).toEqual([
      "alpha",
      "gamma",
      "beta",
      "delta",
    ])
  })

  it("substep preferTargetType is respected", () => {
    const step: WalkthroughStep = {
      id: "s5",
      title: "Step 5",
      nodeIds: ["alpha"],
      narrationMd: "Step 5 narration",
      substeps: [
        { nodeId: "alpha", preferTargetType: "callsite" },
      ],
    }

    const targets = computeStepFocusTargets(step, allNodes)
    expect(targets.length).toBe(1)
    expect(targets[0].nodeId).toBe("alpha")
    expect(targets[0].targetType).toBe("callsite")
  })

  it("falls back to nodeIds order when no focus or substeps", () => {
    const step: WalkthroughStep = {
      id: "s6",
      title: "Step 6",
      nodeIds: ["gamma", "beta", "alpha"],
      narrationMd: "Step 6 narration",
    }

    const targets = computeStepFocusTargets(step, allNodes)
    expect(targets.map((t) => t.nodeId)).toEqual(["gamma", "beta", "alpha"])
  })

  it("skips duplicate nodeIds across phases", () => {
    const step: WalkthroughStep = {
      id: "s7",
      title: "Step 7",
      nodeIds: ["alpha", "beta"],
      narrationMd: "Step 7 narration",
      focus: { primaryNodeId: "alpha" },
      substeps: [
        { nodeId: "alpha" }, // duplicate of focus — should be skipped
        { nodeId: "beta" },
      ],
    }

    const targets = computeStepFocusTargets(step, allNodes)
    // alpha (focus), beta (substep) — alpha substep deduplicated, beta in nodeIds also deduplicated
    expect(targets.map((t) => t.nodeId)).toEqual(["alpha", "beta"])
  })

  it("handles missing nodes gracefully", () => {
    const step: WalkthroughStep = {
      id: "s8",
      title: "Step 8",
      nodeIds: ["nonexistent", "alpha"],
      narrationMd: "Step 8 narration",
    }

    const targets = computeStepFocusTargets(step, allNodes)
    // Only alpha should appear (nonexistent is skipped)
    expect(targets.map((t) => t.nodeId)).toEqual(["alpha"])
  })

  it("handles node with no targets and no file (returns empty for that node)", () => {
    const bareNode = mkNode("bare", {
      file: undefined,
      range: undefined,
      targets: undefined,
    })

    const step: WalkthroughStep = {
      id: "s9",
      title: "Step 9",
      nodeIds: ["bare", "alpha"],
      narrationMd: "Step 9 narration",
    }

    const targets = computeStepFocusTargets(step, [...allNodes, bareNode])
    // bare has no navigable target → only alpha
    expect(targets.map((t) => t.nodeId)).toEqual(["alpha"])
  })

  it("uses node-fallback for nodes without targets array", () => {
    const step: WalkthroughStep = {
      id: "s10",
      title: "Step 10",
      nodeIds: ["delta"],
      narrationMd: "Step 10 narration",
    }

    const targets = computeStepFocusTargets(step, allNodes)
    expect(targets.length).toBe(1)
    expect(targets[0].nodeId).toBe("delta")
    expect(targets[0].source).toBe("node-fallback")
    expect(targets[0].file).toBe("src/delta.ts")
  })

  it("returns empty array for step with no nodeIds", () => {
    const step: WalkthroughStep = {
      id: "s11",
      title: "Step 11",
      nodeIds: [],
      narrationMd: "Step 11 narration",
    }

    const targets = computeStepFocusTargets(step, allNodes)
    expect(targets).toEqual([])
  })
})

// ===========================================================================
// Full walkthrough focus target ordering
// ===========================================================================

describe("computeAllFocusTargets", () => {
  const nodes: WalkthroughNode[] = [
    mkNode("n1", {
      targets: [mkDefinitionTarget("src/n1.ts", mkRange(1, 0, 10, 0))],
    }),
    mkNode("n2", {
      targets: [mkDefinitionTarget("src/n2.ts", mkRange(1, 0, 10, 0))],
    }),
    mkNode("n3", {
      targets: [mkDefinitionTarget("src/n3.ts", mkRange(1, 0, 10, 0))],
    }),
  ]

  const steps: WalkthroughStep[] = [
    {
      id: "step-1",
      title: "Step 1",
      nodeIds: ["n1", "n2"],
      narrationMd: "First",
      focus: { primaryNodeId: "n1" },
    },
    {
      id: "step-2",
      title: "Step 2",
      nodeIds: ["n3"],
      narrationMd: "Second",
    },
  ]

  it("produces correct stepIndex and targetIndex", () => {
    const all = computeAllFocusTargets(steps, nodes)

    // Step 1: n1 (focus), n2 (nodeIds)
    // Step 2: n3 (nodeIds)
    expect(all.length).toBe(3)

    expect(all[0].stepIndex).toBe(0)
    expect(all[0].targetIndex).toBe(0)
    expect(all[0].target.nodeId).toBe("n1")

    expect(all[1].stepIndex).toBe(0)
    expect(all[1].targetIndex).toBe(1)
    expect(all[1].target.nodeId).toBe("n2")

    expect(all[2].stepIndex).toBe(1)
    expect(all[2].targetIndex).toBe(0)
    expect(all[2].target.nodeId).toBe("n3")
  })

  it("returns empty for no steps", () => {
    expect(computeAllFocusTargets([], nodes)).toEqual([])
  })
})

// ===========================================================================
// Node navigation order (node-level Next/Prev)
// ===========================================================================

describe("computeNodeNavigationOrder", () => {
  it("produces unique nodeIds in step focus order", () => {
    const steps: WalkthroughStep[] = [
      {
        id: "s1",
        title: "Step 1",
        nodeIds: ["n1", "n2"],
        narrationMd: "First",
        focus: { primaryNodeId: "n1" },
      },
      {
        id: "s2",
        title: "Step 2",
        nodeIds: ["n2", "n3"],
        narrationMd: "Second",
        focus: { primaryNodeId: "n3" },
      },
    ]

    const order = computeNodeNavigationOrder(steps)
    // n1 from step1 focus, n2 from step1 nodeIds, n3 from step2 focus
    // n2 in step2 is a duplicate — skipped
    expect(order).toEqual(["n1", "n2", "n3"])
  })

  it("respects substep ordering", () => {
    const steps: WalkthroughStep[] = [
      {
        id: "s1",
        title: "Step 1",
        nodeIds: ["a", "b", "c", "d"],
        narrationMd: "Step",
        focus: { primaryNodeId: "a" },
        substeps: [
          { nodeId: "c" },
          { nodeId: "b" },
        ],
      },
    ]

    const order = computeNodeNavigationOrder(steps)
    // a (focus), c (substep 1), b (substep 2), d (remaining nodeIds)
    expect(order).toEqual(["a", "c", "b", "d"])
  })

  it("deduplicates across steps", () => {
    const steps: WalkthroughStep[] = [
      {
        id: "s1",
        title: "Step 1",
        nodeIds: ["x", "y"],
        narrationMd: "First",
      },
      {
        id: "s2",
        title: "Step 2",
        nodeIds: ["y", "z"],
        narrationMd: "Second",
      },
      {
        id: "s3",
        title: "Step 3",
        nodeIds: ["x", "z", "w"],
        narrationMd: "Third",
      },
    ]

    const order = computeNodeNavigationOrder(steps)
    // x, y from step1; z from step2 (y duplicate); w from step3 (x, z duplicates)
    expect(order).toEqual(["x", "y", "z", "w"])
  })

  it("returns empty for no steps", () => {
    expect(computeNodeNavigationOrder([])).toEqual([])
  })

  it("returns empty for steps with no nodeIds", () => {
    const steps: WalkthroughStep[] = [
      {
        id: "s1",
        title: "Step 1",
        nodeIds: [],
        narrationMd: "Empty",
      },
    ]

    expect(computeNodeNavigationOrder(steps)).toEqual([])
  })

  it("handles focus.primaryNodeId not in nodeIds", () => {
    const steps: WalkthroughStep[] = [
      {
        id: "s1",
        title: "Step 1",
        nodeIds: ["a", "b"],
        narrationMd: "Step",
        focus: { primaryNodeId: "c" },
      },
    ]

    const order = computeNodeNavigationOrder(steps)
    // c from focus, then a, b from nodeIds
    expect(order).toEqual(["c", "a", "b"])
  })
})
