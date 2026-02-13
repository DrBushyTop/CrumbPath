// ---------------------------------------------------------------------------
// Unit tests: GuidanceController
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L20
//
// Tests:
//   - Setting a walkthrough populates state
//   - Step navigation updates state
//   - Node focus updates state
//   - Next/Prev advances cursor deterministically
//   - Clear resets state
//   - Change events fire correctly
// ---------------------------------------------------------------------------

import { describe, it, expect, vi, beforeEach } from "vitest"
import { GuidanceController } from "../../guidance/guidanceController.js"
import type { Walkthrough, WalkthroughNode, Range } from "../../walkthrough/types.js"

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
    targets: [
      { type: "definition", file: `src/${id}.ts`, range: mkRange(0, 0, 10, 0) },
    ],
    ...overrides,
  }
}

function mkWalkthrough(overrides: Partial<Walkthrough> = {}): Walkthrough {
  return {
    version: "1",
    createdAt: "2025-01-01T00:00:00Z",
    createdBy: { tool: "test" },
    prompt: "test",
    nodes: [mkNode("n1"), mkNode("n2"), mkNode("n3")],
    edges: [{ from: "n1", to: "n2", type: "calls" }],
    steps: [
      {
        id: "s1",
        title: "Step 1",
        nodeIds: ["n1", "n2"],
        narrationMd: "First step narration.",
        focus: { primaryNodeId: "n1", mode: "definition" },
      },
      {
        id: "s2",
        title: "Step 2",
        nodeIds: ["n2", "n3"],
        narrationMd: "Second step narration.",
        focus: { primaryNodeId: "n3" },
      },
    ],
    ...overrides,
  }
}

// ---- Tests ----------------------------------------------------------------

describe("GuidanceController", () => {
  let controller: GuidanceController

  beforeEach(() => {
    controller = new GuidanceController()
  })

  it("starts with empty state", () => {
    const state = controller.state
    expect(state.activeWalkthroughId).toBeUndefined()
    expect(state.walkthrough).toBeUndefined()
    expect(state.activeStepId).toBeUndefined()
    expect(state.focusNodeId).toBeUndefined()
    expect(state.focusTarget).toBeUndefined()
  })

  it("setWalkthrough populates state and activates step 0", () => {
    const wt = mkWalkthrough()
    controller.setWalkthrough("test-wt", wt)

    const state = controller.state
    expect(state.activeWalkthroughId).toBe("test-wt")
    expect(state.walkthrough).toBe(wt)
    expect(state.activeStepIndex).toBe(0)
    expect(state.activeStepId).toBe("s1")
    expect(state.focusNodeId).toBe("n1")
    expect(state.focusTarget).toBeDefined()
    expect(state.focusTarget!.nodeId).toBe("n1")
  })

  it("setStepIndex updates step and focus", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())
    controller.setStepIndex(1)

    const state = controller.state
    expect(state.activeStepIndex).toBe(1)
    expect(state.activeStepId).toBe("s2")
    // Step 2's focus.primaryNodeId is "n3"
    expect(state.focusNodeId).toBe("n3")
  })

  it("setFocusNode updates focus and step context", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())
    controller.setFocusNode("n2")

    const state = controller.state
    expect(state.focusNodeId).toBe("n2")
    expect(state.focusTarget).toBeDefined()
    expect(state.focusTarget!.nodeId).toBe("n2")
    // n2 appears in step 0 (s1), so step should stay at 0
    expect(state.activeStepIndex).toBe(0)
  })

  it("advance('next') moves to the next node (node-level navigation)", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())

    // Initial: nodeNavCursor at 0 (n1)
    expect(controller.nodeNavCursor).toBe(0)
    expect(controller.nodeNavOrder[0]).toBe("n1")

    // Advance to next node
    const target1 = controller.advance("next")
    expect(target1).toBeDefined()
    expect(target1!.nodeId).toBe("n2")
    expect(controller.nodeNavCursor).toBe(1)

    // Advance again
    const target2 = controller.advance("next")
    expect(target2).toBeDefined()
    expect(target2!.nodeId).toBe("n3")
    expect(controller.nodeNavCursor).toBe(2)
  })

  it("advance('prev') moves to the previous node with wrapping", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())

    // At cursor 0, prev should wrap to last node
    const target = controller.advance("prev")
    expect(target).toBeDefined()
    expect(controller.nodeNavCursor).toBe(controller.nodeNavOrder.length - 1)
    expect(target!.nodeId).toBe("n3")
  })

  it("advance wraps around at the end (node-level)", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())

    const total = controller.nodeNavOrder.length
    // Advance total times → should wrap back to 0
    for (let i = 0; i < total; i++) {
      controller.advance("next")
    }
    expect(controller.nodeNavCursor).toBe(0)
  })

  it("clear resets all state", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())
    controller.clear()

    const state = controller.state
    expect(state.activeWalkthroughId).toBeUndefined()
    expect(state.walkthrough).toBeUndefined()
    expect(state.activeStepId).toBeUndefined()
    expect(state.focusNodeId).toBeUndefined()
    expect(state.focusTarget).toBeUndefined()
    expect(controller.focusTargets.length).toBe(0)
    expect(controller.nodeNavOrder.length).toBe(0)
    expect(controller.nodeNavCursor).toBe(0)
  })

  it("fires onDidChange events on state changes", () => {
    const listener = vi.fn()
    controller.onDidChange(listener)

    const wt = mkWalkthrough()
    controller.setWalkthrough("test-wt", wt)

    // setWalkthrough fires at least once (for step activation)
    expect(listener).toHaveBeenCalled()

    listener.mockClear()
    controller.setStepIndex(1)
    expect(listener).toHaveBeenCalledTimes(1)

    listener.mockClear()
    controller.setFocusNode("n2")
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it("getActiveStep returns the current step", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())
    const step = controller.getActiveStep()
    expect(step).toBeDefined()
    expect(step!.id).toBe("s1")
    expect(step!.title).toBe("Step 1")
  })

  it("getTotalSteps returns step count", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())
    expect(controller.getTotalSteps()).toBe(2)
  })

  it("getNode returns node by ID", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())
    const node = controller.getNode("n2")
    expect(node).toBeDefined()
    expect(node!.label).toBe("Node n2")
  })

  it("advance returns undefined when no targets", () => {
    // No walkthrough set
    const target = controller.advance("next")
    expect(target).toBeUndefined()
  })

  it("advance updates active step when moving to a node in a different step", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())

    // Initial state: step 0 (s1), node n1
    expect(controller.state.activeStepIndex).toBe(0)

    // n1 is in step 0, n2 is in step 0, n3 is in step 1
    // Advance twice to get to n3 (step 1)
    controller.advance("next") // n2 (still step 0)
    expect(controller.state.activeStepIndex).toBe(0)

    controller.advance("next") // n3 (step 1)
    expect(controller.state.activeStepIndex).toBe(1)
    expect(controller.state.focusNodeId).toBe("n3")
  })

  it("nodeNavOrder contains unique nodeIds in step order", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())

    // mkWalkthrough has:
    // Step 1: nodeIds=["n1","n2"], focus.primaryNodeId="n1"
    // Step 2: nodeIds=["n2","n3"], focus.primaryNodeId="n3"
    // Expected order: n1 (focus s1), n2 (remaining s1), n3 (focus s2)
    // n2 in step 2 is a duplicate, skipped
    expect([...controller.nodeNavOrder]).toEqual(["n1", "n2", "n3"])
  })

  it("setFocusNode with nonexistent node does not crash", () => {
    controller.setWalkthrough("test-wt", mkWalkthrough())
    controller.setFocusNode("nonexistent")

    // Focus should remain at the previous value
    // (the controller warns but doesn't update)
    expect(controller.state.focusNodeId).not.toBe("nonexistent")
  })
})
