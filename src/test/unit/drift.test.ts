// ---------------------------------------------------------------------------
// Unit tests: drift detection (Layer 1)
// Spec: docs/walkthrough-extension/verification-plan.md#L42
//       docs/walkthrough-extension/walkthrough-format.md#L63
//
// Tests all five drift statuses: unchanged, changed, moved, missing,
// flow_changed.  Uses injected ReadFileFn stubs — no real filesystem.
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import {
  computeNodeDrift,
  detectFlowChanges,
  type ReadFileFn,
} from "../../walkthrough/drift.js"
import { stableHash } from "../../walkthrough/hash.js"
import type {
  Walkthrough,
  WalkthroughNode,
  DriftStatus,
} from "../../walkthrough/types.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal walkthrough with given nodes and no edges/steps. */
function wt(nodes: WalkthroughNode[]): Walkthrough {
  return {
    version: "1",
    createdAt: "2025-01-01T00:00:00Z",
    createdBy: { tool: "test" },
    prompt: "test",
    nodes,
    edges: [],
    steps: [],
  }
}

/** Build a file reader that returns content from a lookup map. */
function fakeReader(files: Record<string, string>): ReadFileFn {
  return (absolutePath: string) => files[absolutePath] ?? null
}

const WORKSPACE = "/workspace"

// A simple source file for testing
const GREETER_SRC = `export function greet(name: string): string {
  const formatted = formatName(name)
  return \`Hello, \${formatted}!\`
}

export function formatName(name: string): string {
  const trimmed = name.trim()
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}
`

const GREETER_HASH = stableHash(GREETER_SRC)

// Range covering the `greet` function body (lines 0–3)
const GREET_RANGE = {
  start: { line: 0, character: 0 },
  end: { line: 3, character: 1 },
}

const GREET_RANGE_TEXT = `export function greet(name: string): string {
  const formatted = formatName(name)
  return \`Hello, \${formatted}!\`
}`
const GREET_RANGE_HASH = stableHash(GREET_RANGE_TEXT)

// ---------------------------------------------------------------------------
// Status: unchanged
// ---------------------------------------------------------------------------

describe("drift – unchanged", () => {
  it("reports unchanged when textHash matches", () => {
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      fingerprint: { textHash: GREETER_HASH, createdAt: "2025-01-01T00:00:00Z" },
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: GREETER_SRC })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("unchanged")
  })

  it("reports unchanged when rangeHash matches (even if full file hash differs)", () => {
    // Add some extra content to the file outside the range so the full-file
    // hash differs, but the range hash should still match.
    const extendedSrc = GREETER_SRC + "\n// extra comment\n"
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      range: GREET_RANGE,
      symbol: { name: "greet" },
      fingerprint: {
        textHash: GREETER_HASH,
        rangeHash: GREET_RANGE_HASH,
        createdAt: "2025-01-01T00:00:00Z",
      },
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: extendedSrc })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    // rangeHash matches → unchanged
    expect(report.get("n1")!.status).toBe("unchanged")
  })

  it("reports unchanged for virtual nodes (no file)", () => {
    const node: WalkthroughNode = {
      id: "v1",
      kind: "topic",
      label: "Architecture Overview",
    }
    const reader = fakeReader({})
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("v1")!.status).toBe("unchanged")
  })

  it("reports unchanged when no fingerprint is stored", () => {
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: GREETER_SRC })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("unchanged")
    expect(report.get("n1")!.detail).toContain("No fingerprint")
  })

  it("reports unchanged when no textHash in fingerprint", () => {
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      fingerprint: { textHash: "", createdAt: "2025-01-01T00:00:00Z" },
    }
    // textHash is falsy → treated as no textHash
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: GREETER_SRC })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("unchanged")
  })

  it("reports unchanged when surrounding code changes but range content is identical", () => {
    // Modify file outside the greet function range
    const modifiedSrc = GREETER_SRC.replace(
      "export function formatName",
      "export function formatFullName",
    )
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      range: GREET_RANGE,
      symbol: { name: "greet" },
      fingerprint: {
        textHash: GREETER_HASH,
        rangeHash: GREET_RANGE_HASH,
        createdAt: "2025-01-01T00:00:00Z",
      },
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: modifiedSrc })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("unchanged")
  })
})

// ---------------------------------------------------------------------------
// Status: missing
// ---------------------------------------------------------------------------

describe("drift – missing", () => {
  it("reports missing when file does not exist", () => {
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      fingerprint: { textHash: "abc123", createdAt: "2025-01-01T00:00:00Z" },
    }
    const reader = fakeReader({}) // empty — no files
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("missing")
    expect(report.get("n1")!.detail).toContain("no longer exists")
  })

  it("includes stored textHash in result", () => {
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      fingerprint: { textHash: "stored-hash", createdAt: "2025-01-01T00:00:00Z" },
    }
    const reader = fakeReader({})
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.storedTextHash).toBe("stored-hash")
  })
})

// ---------------------------------------------------------------------------
// Status: changed
// ---------------------------------------------------------------------------

describe("drift – changed", () => {
  it("reports changed when file content hash differs and no symbol info", () => {
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      fingerprint: { textHash: "old-hash-value", createdAt: "2025-01-01T00:00:00Z" },
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: GREETER_SRC })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("changed")
  })

  it("reports changed when symbol body was edited in place", () => {
    // Modify the greet function body (so rangeHash differs, but symbol
    // is still found at the same location)
    const modifiedSrc = GREETER_SRC.replace("Hello", "Goodbye")
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      range: GREET_RANGE,
      symbol: { name: "greet" },
      fingerprint: {
        textHash: GREETER_HASH,
        rangeHash: GREET_RANGE_HASH,
        createdAt: "2025-01-01T00:00:00Z",
      },
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: modifiedSrc })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("changed")
    expect(report.get("n1")!.detail).toContain("greet")
  })

  it("reports changed when symbol is not found and file hash differs", () => {
    // File content completely different — symbol gone
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      symbol: { name: "greet" },
      fingerprint: { textHash: "old-hash", createdAt: "2025-01-01T00:00:00Z" },
    }
    const reader = fakeReader({
      [`${WORKSPACE}/src/greeter.ts`]: "// completely different file\nexport const x = 42\n",
    })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("changed")
    expect(report.get("n1")!.detail).toContain("symbol not found")
  })

  it("reports changed when range is out of bounds and symbol not found", () => {
    // Short file with range pointing beyond its end
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      range: { start: { line: 100, character: 0 }, end: { line: 105, character: 1 } },
      symbol: { name: "greet" },
      fingerprint: { textHash: "old-hash", createdAt: "2025-01-01T00:00:00Z" },
    }
    const reader = fakeReader({
      [`${WORKSPACE}/src/greeter.ts`]: "export const x = 42\n",
    })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("changed")
  })
})

// ---------------------------------------------------------------------------
// Status: moved
// ---------------------------------------------------------------------------

describe("drift – moved", () => {
  it("reports moved when range is out of bounds but symbol exists in file", () => {
    // File was truncated but the symbol is still there
    const shortSrc = `export function greet() { return "hi" }\n`
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      range: { start: { line: 50, character: 0 }, end: { line: 55, character: 1 } },
      symbol: { name: "greet" },
      fingerprint: { textHash: "old-hash", createdAt: "2025-01-01T00:00:00Z" },
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: shortSrc })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("moved")
    expect(report.get("n1")!.detail).toContain("out of bounds")
    expect(report.get("n1")!.detail).toContain("greet")
  })

  it("reports moved when stored range text is found at different location", () => {
    // Original: greet is at lines 0–3, formatName at lines 5–8.
    // "Moved" version: swap the order so greet is now at lines 5–8.
    const movedSrc = `export function formatName(name: string): string {
  const trimmed = name.trim()
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}

export function greet(name: string): string {
  const formatted = formatName(name)
  return \`Hello, \${formatted}!\`
}
`
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      range: GREET_RANGE, // lines 0–3
      symbol: { name: "greet" },
      fingerprint: {
        textHash: GREETER_HASH,
        rangeHash: GREET_RANGE_HASH,
        createdAt: "2025-01-01T00:00:00Z",
      },
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: movedSrc })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("moved")
    expect(report.get("n1")!.detail).toContain("moved within file")
  })
})

// ---------------------------------------------------------------------------
// Status: flow_changed
// ---------------------------------------------------------------------------

describe("drift – flow_changed", () => {
  it("reports flow_changed when outgoing edge hash differs", () => {
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      fingerprint: {
        textHash: GREETER_HASH,
        outgoingEdgeHash: "original-edge-hash",
        createdAt: "2025-01-01T00:00:00Z",
      },
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: GREETER_SRC })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)

    // Initially unchanged by computeNodeDrift
    expect(report.get("n1")!.status).toBe("unchanged")

    // Apply flow_changed detection with differing outgoing edge hash
    detectFlowChanges(wt([node]), report, new Map([["n1", "different-edge-hash"]]))
    expect(report.get("n1")!.status).toBe("flow_changed")
    expect(report.get("n1")!.detail).toContain("Outgoing edge hash changed")
  })

  it("does not override missing status with flow_changed", () => {
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      fingerprint: {
        textHash: "stored-hash",
        outgoingEdgeHash: "original-edge-hash",
        createdAt: "2025-01-01T00:00:00Z",
      },
    }
    const reader = fakeReader({}) // file missing
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)
    expect(report.get("n1")!.status).toBe("missing")

    detectFlowChanges(wt([node]), report, new Map([["n1", "different-edge-hash"]]))
    // Should still be missing, not overridden
    expect(report.get("n1")!.status).toBe("missing")
  })

  it("skips nodes without outgoingEdgeHash in fingerprint", () => {
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      fingerprint: { textHash: GREETER_HASH, createdAt: "2025-01-01T00:00:00Z" },
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: GREETER_SRC })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)

    detectFlowChanges(wt([node]), report, new Map([["n1", "some-hash"]]))
    expect(report.get("n1")!.status).toBe("unchanged")
  })

  it("does not change status when outgoing edge hash matches", () => {
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      fingerprint: {
        textHash: GREETER_HASH,
        outgoingEdgeHash: "matching-hash",
        createdAt: "2025-01-01T00:00:00Z",
      },
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: GREETER_SRC })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)

    detectFlowChanges(wt([node]), report, new Map([["n1", "matching-hash"]]))
    expect(report.get("n1")!.status).toBe("unchanged")
  })

  it("skips entirely when no currentOutgoingEdgeHashes provided", () => {
    const node: WalkthroughNode = {
      id: "n1",
      kind: "function",
      label: "greet",
      file: "src/greeter.ts",
      fingerprint: {
        textHash: GREETER_HASH,
        outgoingEdgeHash: "original-hash",
        createdAt: "2025-01-01T00:00:00Z",
      },
    }
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: GREETER_SRC })
    const report = computeNodeDrift(wt([node]), WORKSPACE, reader)

    detectFlowChanges(wt([node]), report)
    expect(report.get("n1")!.status).toBe("unchanged")
  })
})

// ---------------------------------------------------------------------------
// DriftStatus type coverage
// ---------------------------------------------------------------------------

describe("DriftStatus exhaustiveness", () => {
  it("covers all five expected statuses", () => {
    const statuses: DriftStatus[] = [
      "unchanged",
      "changed",
      "moved",
      "missing",
      "flow_changed",
    ]
    expect(statuses).toHaveLength(5)
  })
})

// ---------------------------------------------------------------------------
// Multiple nodes
// ---------------------------------------------------------------------------

describe("drift – multi-node walkthrough", () => {
  it("returns a result for every node", () => {
    const nodes: WalkthroughNode[] = [
      {
        id: "n1",
        kind: "function",
        label: "greet",
        file: "src/greeter.ts",
        fingerprint: { textHash: GREETER_HASH, createdAt: "2025-01-01T00:00:00Z" },
      },
      {
        id: "n2",
        kind: "function",
        label: "missing-node",
        file: "src/missing.ts",
        fingerprint: { textHash: "xxx", createdAt: "2025-01-01T00:00:00Z" },
      },
      {
        id: "v1",
        kind: "topic",
        label: "Virtual",
        // no file
      },
    ]
    const reader = fakeReader({ [`${WORKSPACE}/src/greeter.ts`]: GREETER_SRC })
    const report = computeNodeDrift(wt(nodes), WORKSPACE, reader)

    expect(report.size).toBe(3)
    expect(report.get("n1")!.status).toBe("unchanged")
    expect(report.get("n2")!.status).toBe("missing")
    expect(report.get("v1")!.status).toBe("unchanged")
  })
})
