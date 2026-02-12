// ---------------------------------------------------------------------------
// Unit tests: Decoration range computation
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L142
//
// Tests:
//   - Focus target gets "focus" category
//   - Other step nodes get "step-node" category
//   - Moved nodes get "moved" category
//   - Missing nodes are excluded
//   - Entries grouped by file correctly
//   - Focus target from callsite added explicitly when not in step nodes
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import {
  computeDecorationEntries,
  groupByFile,
} from "../../guidance/decorations.js"
import type { WalkthroughNode, Range, DriftStatus } from "../../walkthrough/types.js"
import type { ResolvedTarget } from "../../navigator/targets.js"

// ---- Helpers --------------------------------------------------------------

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

function mkResolvedTarget(
  nodeId: string,
  file: string,
  range: Range,
): ResolvedTarget {
  return {
    nodeId,
    file,
    range,
    source: "target",
    targetType: "definition",
  }
}

// ===========================================================================
// computeDecorationEntries
// ===========================================================================

describe("computeDecorationEntries", () => {
  const nodes: WalkthroughNode[] = [
    mkNode("n1", {
      file: "src/n1.ts",
      range: mkRange(1, 0, 10, 0),
      targets: [
        { type: "definition", file: "src/n1.ts", range: mkRange(1, 0, 10, 0) },
      ],
    }),
    mkNode("n2", {
      file: "src/n2.ts",
      range: mkRange(5, 0, 15, 0),
      targets: [
        { type: "definition", file: "src/n2.ts", range: mkRange(5, 0, 15, 0) },
      ],
    }),
    mkNode("n3", {
      file: "src/n3.ts",
      range: mkRange(20, 0, 30, 0),
      targets: [
        { type: "definition", file: "src/n3.ts", range: mkRange(20, 0, 30, 0) },
      ],
    }),
  ]

  it("assigns 'focus' category to the focus target node", () => {
    const focusTarget = mkResolvedTarget("n1", "src/n1.ts", mkRange(1, 0, 10, 0))
    const entries = computeDecorationEntries(
      focusTarget,
      ["n1", "n2"],
      nodes,
    )

    const focusEntries = entries.filter((e) => e.category === "focus")
    expect(focusEntries.length).toBe(1)
    expect(focusEntries[0].nodeId).toBe("n1")
  })

  it("assigns 'step-node' category to non-focus step nodes", () => {
    const focusTarget = mkResolvedTarget("n1", "src/n1.ts", mkRange(1, 0, 10, 0))
    const entries = computeDecorationEntries(
      focusTarget,
      ["n1", "n2"],
      nodes,
    )

    const stepNodeEntries = entries.filter((e) => e.category === "step-node")
    expect(stepNodeEntries.length).toBe(1)
    expect(stepNodeEntries[0].nodeId).toBe("n2")
  })

  it("assigns 'moved' category to nodes with moved drift status", () => {
    const focusTarget = mkResolvedTarget("n1", "src/n1.ts", mkRange(1, 0, 10, 0))
    const getDrift = (nodeId: string): DriftStatus | undefined => {
      if (nodeId === "n2") return "moved"
      return "unchanged"
    }

    const entries = computeDecorationEntries(
      focusTarget,
      ["n1", "n2"],
      nodes,
      getDrift,
    )

    const movedEntries = entries.filter((e) => e.category === "moved")
    expect(movedEntries.length).toBe(1)
    expect(movedEntries[0].nodeId).toBe("n2")
  })

  it("excludes nodes with 'missing' drift status", () => {
    const focusTarget = mkResolvedTarget("n1", "src/n1.ts", mkRange(1, 0, 10, 0))
    const getDrift = (nodeId: string): DriftStatus | undefined => {
      if (nodeId === "n2") return "missing"
      return "unchanged"
    }

    const entries = computeDecorationEntries(
      focusTarget,
      ["n1", "n2"],
      nodes,
      getDrift,
    )

    expect(entries.find((e) => e.nodeId === "n2")).toBeUndefined()
    expect(entries.length).toBe(1)
  })

  it("handles no focus target (all step-node)", () => {
    const entries = computeDecorationEntries(
      undefined,
      ["n1", "n2"],
      nodes,
    )

    expect(entries.every((e) => e.category === "step-node")).toBe(true)
    expect(entries.length).toBe(2)
  })

  it("adds explicit focus entry when focus target is at a different file than step nodes", () => {
    // Focus target points to a callsite in a different file
    const focusTarget = mkResolvedTarget(
      "n1",
      "src/caller.ts",
      mkRange(50, 0, 50, 30),
    )

    const entries = computeDecorationEntries(
      focusTarget,
      ["n1", "n2"],
      nodes,
    )

    // Should have: n1 as focus (at caller.ts), n1 also as step-node?, n2 as step-node
    // Actually n1 in step nodes gets "focus" category because nodeId matches
    const focusEntries = entries.filter((e) => e.category === "focus")
    // n1 in step nodes should be "focus", plus explicit focus entry at caller.ts
    expect(focusEntries.length).toBeGreaterThanOrEqual(1)

    // At least one focus entry should reference caller.ts
    const callerFocus = focusEntries.find((e) => e.file === "src/caller.ts")
    expect(callerFocus).toBeDefined()
  })

  it("skips nodes not found in the nodes array", () => {
    const entries = computeDecorationEntries(
      undefined,
      ["nonexistent", "n1"],
      nodes,
    )

    expect(entries.length).toBe(1)
    expect(entries[0].nodeId).toBe("n1")
  })

  it("uses targets[0] file/range when node has targets but no definition", () => {
    const nodeWithCallsite = mkNode("c1", {
      targets: [
        { type: "callsite", file: "src/caller.ts", range: mkRange(10, 0, 10, 30) },
      ],
      file: "src/old.ts",
      range: mkRange(0, 0, 5, 0),
    })

    const entries = computeDecorationEntries(
      undefined,
      ["c1"],
      [...nodes, nodeWithCallsite],
    )

    expect(entries.length).toBe(1)
    expect(entries[0].file).toBe("src/caller.ts")
    expect(entries[0].range.start.line).toBe(10)
  })
})

// ===========================================================================
// groupByFile
// ===========================================================================

describe("groupByFile", () => {
  it("groups entries by file path", () => {
    const entries = [
      {
        range: mkRange(1, 0, 5, 0),
        file: "src/a.ts",
        category: "focus" as const,
        nodeId: "n1",
      },
      {
        range: mkRange(10, 0, 15, 0),
        file: "src/a.ts",
        category: "step-node" as const,
        nodeId: "n2",
      },
      {
        range: mkRange(20, 0, 25, 0),
        file: "src/b.ts",
        category: "step-node" as const,
        nodeId: "n3",
      },
    ]

    const grouped = groupByFile(entries)
    expect(grouped.size).toBe(2)
    expect(grouped.get("src/a.ts")!.length).toBe(2)
    expect(grouped.get("src/b.ts")!.length).toBe(1)
  })

  it("returns empty map for empty entries", () => {
    const grouped = groupByFile([])
    expect(grouped.size).toBe(0)
  })
})
