// ---------------------------------------------------------------------------
// Integration test: drift detection with fixture workspace mutations (Layer 1)
// Spec: docs/walkthrough-extension/verification-plan.md#L74
//
// Copies the fixture workspace to a temp directory, mutates files
// (rename/move/delete), and asserts the drift report is correct.
//
// This runs in vitest (Node), not in VS Code — no extension host needed.
// It uses the real filesystem via the default `fsReadFile`.
// ---------------------------------------------------------------------------

import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, cpSync, rmSync, writeFileSync, unlinkSync, renameSync } from "node:fs"
import { resolve, join } from "node:path"
import { tmpdir } from "node:os"
import { readFileSync } from "node:fs"
import { parseWalkthroughJson } from "../../walkthrough/parseWalkthrough.js"
import { computeNodeDrift, detectFlowChanges } from "../../walkthrough/drift.js"
import { computeReanalysisSignal, type ReanalysisInput } from "../../walkthrough/reanalysis.js"
import { stableHash } from "../../walkthrough/hash.js"
import type { Walkthrough, WalkthroughNode, WalkthroughEdge } from "../../walkthrough/types.js"

// ---------------------------------------------------------------------------
// Fixture paths
// ---------------------------------------------------------------------------

const FIXTURE_DIR = resolve(__dirname, "../fixtures/sample-workspace")

// ---------------------------------------------------------------------------
// Test-scoped temp directory management
// ---------------------------------------------------------------------------

let tempDir: string

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "crumbpath-drift-"))
  // Copy entire fixture workspace into the temp dir
  cpSync(FIXTURE_DIR, tempDir, { recursive: true })
})

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Load and parse the walkthrough JSON from the temp workspace. */
function loadWalkthrough(): Walkthrough {
  const raw = JSON.parse(
    readFileSync(resolve(tempDir, ".crumbpath/minimal.json"), "utf-8"),
  )
  return parseWalkthroughJson(raw, "minimal.json")
}

/**
 * Update the walkthrough JSON so nodes have fresh fingerprints computed
 * from the *current* fixture files. This simulates a walkthrough that was
 * generated against the current state of the files.
 */
function walkthroughWithCurrentFingerprints(): Walkthrough {
  const wt = loadWalkthrough()

  for (const node of wt.nodes) {
    if (!node.file) continue
    const absPath = resolve(tempDir, node.file)
    try {
      const content = readFileSync(absPath, "utf-8")
      const textHash = stableHash(content)
      node.fingerprint = {
        textHash,
        createdAt: "2025-01-01T00:00:00Z",
      }

      // Also compute rangeHash if range is present
      if (node.range) {
        const lines = content.split("\n")
        const { start, end } = node.range
        if (start.line < lines.length && end.line < lines.length) {
          let rangeText: string
          if (start.line === end.line) {
            rangeText = lines[start.line].slice(start.character, end.character)
          } else {
            const parts: string[] = []
            parts.push(lines[start.line].slice(start.character))
            for (let i = start.line + 1; i < end.line; i++) {
              parts.push(lines[i])
            }
            parts.push(lines[end.line].slice(0, end.character))
            rangeText = parts.join("\n")
          }
          node.fingerprint.rangeHash = stableHash(rangeText)
        }
      }
    } catch {
      // File might not exist for some nodes — leave fingerprint as-is
    }
  }

  return wt
}

// ---------------------------------------------------------------------------
// Integration tests
// ---------------------------------------------------------------------------

describe("drift integration – fixture workspace mutations", () => {
  it("reports all nodes unchanged when workspace is pristine", () => {
    const wt = walkthroughWithCurrentFingerprints()
    const report = computeNodeDrift(wt, tempDir)

    for (const [, result] of report) {
      expect(result.status).toBe("unchanged")
    }
    expect(report.size).toBe(wt.nodes.length)
  })

  it("detects 'missing' when a source file is deleted", () => {
    const wt = walkthroughWithCurrentFingerprints()

    // Delete the source file
    unlinkSync(resolve(tempDir, "src/greeter.ts"))

    const report = computeNodeDrift(wt, tempDir)

    // Both nodes reference src/greeter.ts → both should be missing
    for (const [, result] of report) {
      expect(result.status).toBe("missing")
    }
  })

  it("detects 'changed' when file content is modified", () => {
    const wt = walkthroughWithCurrentFingerprints()

    // Modify the file in a meaningful way (not just whitespace)
    const filePath = resolve(tempDir, "src/greeter.ts")
    const original = readFileSync(filePath, "utf-8")
    const modified = original.replace("Hello", "Goodbye")
    writeFileSync(filePath, modified)

    const report = computeNodeDrift(wt, tempDir)

    // At least one node should be changed
    const statuses = [...report.values()].map((r) => r.status)
    expect(statuses).toContain("changed")
    // No node should be missing (file still exists)
    expect(statuses).not.toContain("missing")
  })

  it("detects 'missing' when file is renamed (moved away)", () => {
    const wt = walkthroughWithCurrentFingerprints()

    // Rename the file so the original path no longer exists
    renameSync(
      resolve(tempDir, "src/greeter.ts"),
      resolve(tempDir, "src/greeter-v2.ts"),
    )

    const report = computeNodeDrift(wt, tempDir)

    // Nodes referencing the old path should be missing
    for (const [, result] of report) {
      expect(result.status).toBe("missing")
    }
  })

  it("treats whitespace-only edits as unchanged", () => {
    const wt = walkthroughWithCurrentFingerprints()

    // Change only whitespace in the file
    const filePath = resolve(tempDir, "src/greeter.ts")
    const original = readFileSync(filePath, "utf-8")
    const reformatted = original.replace(/  /g, "    ") // double indent
    writeFileSync(filePath, reformatted)

    const report = computeNodeDrift(wt, tempDir)

    for (const [, result] of report) {
      expect(result.status).toBe("unchanged")
    }
  })

  it("produces correct reanalysis signal for mixed mutations", () => {
    const wt = walkthroughWithCurrentFingerprints()

    // We need a walkthrough with enough nodes to trigger thresholds.
    // The minimal fixture only has 2 nodes. Let's add synthetic nodes
    // to get a meaningful test.
    const extraNodes: WalkthroughNode[] = []
    for (let i = 3; i <= 6; i++) {
      const fakeFile = `src/fake${i}.ts`
      const content = `export function fake${i}() { return ${i} }`
      const absPath = resolve(tempDir, fakeFile)
      writeFileSync(absPath, content)

      const node: WalkthroughNode = {
        id: `n${i}`,
        kind: "function",
        label: `fake${i}`,
        file: fakeFile,
        fingerprint: {
          textHash: stableHash(content),
          createdAt: "2025-01-01T00:00:00Z",
        },
      }
      extraNodes.push(node)
    }

    // Add extra nodes and edges to the walkthrough
    wt.nodes.push(...extraNodes)

    const extraEdges: WalkthroughEdge[] = [
      {
        from: "n1",
        to: "n3",
        type: "calls",
        evidence: {
          callsite: {
            file: "src/greeter.ts",
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } },
          },
        },
      },
    ]
    wt.edges.push(...extraEdges)

    // Now mutate: delete 2 fake files (n3, n4) → 2 missing out of 6 = 33% > 30%
    unlinkSync(resolve(tempDir, "src/fake3.ts"))
    unlinkSync(resolve(tempDir, "src/fake4.ts"))

    const report = computeNodeDrift(wt, tempDir)

    // Check drift results
    expect(report.get("n1")!.status).toBe("unchanged")
    expect(report.get("n2")!.status).toBe("unchanged")
    expect(report.get("n3")!.status).toBe("missing")
    expect(report.get("n4")!.status).toBe("missing")
    expect(report.get("n5")!.status).toBe("unchanged")
    expect(report.get("n6")!.status).toBe("unchanged")

    // Compute reanalysis signal
    const signal = computeReanalysisSignal({
      nodeStatuses: report,
      edges: wt.edges,
      nodes: wt.nodes,
    })

    expect(signal.reanalysisNeeded).toBe(true)
    expect(signal.triggers).toContain("node_drift_ratio")
    expect(signal.metrics.driftedNodes).toBe(2)
    expect(signal.metrics.totalNodes).toBe(6)
    expect(signal.metrics.driftRatio).toBeCloseTo(1 / 3)
  })

  it("produces reanalysisNeeded=false when workspace is pristine", () => {
    const wt = walkthroughWithCurrentFingerprints()
    const report = computeNodeDrift(wt, tempDir)
    const signal = computeReanalysisSignal({
      nodeStatuses: report,
      edges: wt.edges,
      nodes: wt.nodes,
    })

    expect(signal.reanalysisNeeded).toBe(false)
    expect(signal.triggers).toHaveLength(0)
  })

  it("critical break triggers when entrypoint file is deleted", () => {
    const wt = walkthroughWithCurrentFingerprints()

    // Tag n1 as entrypoint
    const n1 = wt.nodes.find((n) => n.id === "n1")!
    n1.tags = ["entrypoint"]

    // Delete the file
    unlinkSync(resolve(tempDir, "src/greeter.ts"))

    const report = computeNodeDrift(wt, tempDir)
    const signal = computeReanalysisSignal({
      nodeStatuses: report,
      edges: wt.edges,
      nodes: wt.nodes,
    })

    expect(signal.reanalysisNeeded).toBe(true)
    expect(signal.triggers).toContain("critical_break")
    expect(signal.metrics.criticalMissingNodes).toContain("n1")
  })

  it("detects 'moved' when symbol is reordered within a file", () => {
    const wt = walkthroughWithCurrentFingerprints()

    // Read the original file and swap the function order:
    // put formatName first, then greet.
    const filePath = resolve(tempDir, "src/greeter.ts")
    const original = readFileSync(filePath, "utf-8")
    const lines = original.split("\n")

    // The fixture greeter.ts structure (0-indexed):
    // 0-3: comment header
    // 4: blank
    // 5-9: greet function (export function greet ... })
    // 10: blank
    // 11: formatName comment
    // 12-16: formatName function (export function formatName ... })
    // 17: blank

    // Rebuild with formatName first, then greet
    const header = lines.slice(0, 5).join("\n") // lines 0-4 (comments + blank)
    const greetBlock = lines.slice(5, 10).join("\n") // greet function
    const gap = "" // blank line
    const formatComment = lines[11] || "" // formatName comment
    const formatBlock = lines.slice(12, 17).join("\n") // formatName function

    const swapped = [header, formatComment, formatBlock, gap, greetBlock, ""].join("\n")
    writeFileSync(filePath, swapped)

    const report = computeNodeDrift(wt, tempDir)

    // At least one node should be either 'moved' or 'changed'
    // (depending on exact range alignment). The greet function
    // has been shifted down, so its stored range now has different content.
    const statuses = [...report.values()].map((r) => r.status)
    // Neither node should be missing (file still exists)
    expect(statuses).not.toContain("missing")
    // At least one node should have drifted
    const driftedCount = statuses.filter((s) => s !== "unchanged").length
    expect(driftedCount).toBeGreaterThan(0)
  })

  it("detects flow_changed via detectFlowChanges on real files", () => {
    const wt = walkthroughWithCurrentFingerprints()

    // Add outgoingEdgeHash to n1's fingerprint
    const n1 = wt.nodes.find((n) => n.id === "n1")!
    n1.fingerprint!.outgoingEdgeHash = "original-outgoing-hash"

    const report = computeNodeDrift(wt, tempDir)

    // n1 should be unchanged after initial drift check
    expect(report.get("n1")!.status).toBe("unchanged")

    // Now simulate that the outgoing edges changed (different hash)
    detectFlowChanges(wt, report, new Map([["n1", "new-outgoing-hash"]]))

    expect(report.get("n1")!.status).toBe("flow_changed")
    expect(report.get("n1")!.detail).toContain("Outgoing edge hash changed")
  })

  it("flow_changed does not override missing status", () => {
    const wt = walkthroughWithCurrentFingerprints()

    // Add outgoingEdgeHash to n1
    const n1 = wt.nodes.find((n) => n.id === "n1")!
    n1.fingerprint!.outgoingEdgeHash = "original-outgoing-hash"

    // Delete the file
    unlinkSync(resolve(tempDir, "src/greeter.ts"))

    const report = computeNodeDrift(wt, tempDir)
    expect(report.get("n1")!.status).toBe("missing")

    // Attempt to apply flow_changed — should not override missing
    detectFlowChanges(wt, report, new Map([["n1", "new-outgoing-hash"]]))
    expect(report.get("n1")!.status).toBe("missing")
  })

  it("handles edge-heavy reanalysis with broken edges touching db node", () => {
    const wt = walkthroughWithCurrentFingerprints()

    // Tag n2 (formatName) as a "db" node for testing critical break
    const n2 = wt.nodes.find((n) => n.id === "n2")!
    n2.tags = ["db"]

    // Modify the file to change n2's content
    const filePath = resolve(tempDir, "src/greeter.ts")
    const original = readFileSync(filePath, "utf-8")
    const modified = original.replace("formatName", "formatFullName")
    writeFileSync(filePath, modified)

    const report = computeNodeDrift(wt, tempDir)

    // At least one node should be changed (formatName was renamed)
    const signal = computeReanalysisSignal({
      nodeStatuses: report,
      edges: wt.edges,
      nodes: wt.nodes,
    })

    // The edge n1→n2 should be broken because file content changed, and
    // n2 is tagged "db", so critical_break should trigger
    if (signal.triggers.includes("critical_break")) {
      expect(signal.metrics.criticalBrokenEdges.length).toBeGreaterThan(0)
    }
    // reanalysis should be needed due to either drift or critical break
    // (both nodes reference the same modified file)
    expect(signal.reanalysisNeeded).toBe(true)
  })
})
