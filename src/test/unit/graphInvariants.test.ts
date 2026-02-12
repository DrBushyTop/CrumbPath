// ---------------------------------------------------------------------------
// Unit tests: graph invariants (Layer 1)
// Spec: docs/walkthrough-extension/verification-plan.md#L42
//
// Validates structural invariants that every walkthrough graph must satisfy,
// independent of drift detection. These are pure-function tests on parsed data.
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseWalkthroughJson } from "../../walkthrough/parseWalkthrough.js"
import type { Walkthrough } from "../../walkthrough/types.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FIXTURE_DIR = resolve(__dirname, "../fixtures/sample-workspace")

/** Load and parse the fixture walkthrough JSON. */
function loadFixture(): Walkthrough {
  const raw = JSON.parse(
    readFileSync(resolve(FIXTURE_DIR, ".crumbpath/minimal.json"), "utf-8"),
  )
  return parseWalkthroughJson(raw, "minimal.json")
}

// ---------------------------------------------------------------------------
// Graph invariants
// ---------------------------------------------------------------------------

describe("graph invariants", () => {
  it("all node IDs are unique", () => {
    const wt = loadFixture()
    const ids = wt.nodes.map((n) => n.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("all step IDs are unique", () => {
    const wt = loadFixture()
    const ids = wt.steps.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("every edge references existing node IDs", () => {
    const wt = loadFixture()
    const nodeIds = new Set(wt.nodes.map((n) => n.id))
    for (const edge of wt.edges) {
      expect(nodeIds.has(edge.from)).toBe(true)
      expect(nodeIds.has(edge.to)).toBe(true)
    }
  })

  it("every step references existing node IDs", () => {
    const wt = loadFixture()
    const nodeIds = new Set(wt.nodes.map((n) => n.id))
    for (const step of wt.steps) {
      for (const nid of step.nodeIds) {
        expect(nodeIds.has(nid)).toBe(true)
      }
    }
  })

  it("has at least one node and one step", () => {
    const wt = loadFixture()
    expect(wt.nodes.length).toBeGreaterThanOrEqual(1)
    expect(wt.steps.length).toBeGreaterThanOrEqual(1)
  })

  it("edge evidence callsite references real files (when present)", () => {
    const wt = loadFixture()
    for (const edge of wt.edges) {
      if (edge.evidence?.callsite) {
        // File path should be non-empty and look repo-relative
        expect(edge.evidence.callsite.file.length).toBeGreaterThan(0)
        expect(edge.evidence.callsite.file).not.toMatch(/^\//) // not absolute
      }
    }
  })

  it("graphStats (if present) match actual counts", () => {
    const wt = loadFixture()
    const stats = wt.analysisContext?.graphStats
    if (stats) {
      expect(stats.nodes).toBe(wt.nodes.length)
      expect(stats.edges).toBe(wt.edges.length)
    }
  })
})
