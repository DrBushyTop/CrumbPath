// ---------------------------------------------------------------------------
// Unit tests: Cursor Follower
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L192
//
// Tests:
//   - positionInRange helper (inside, outside, boundary cases)
//   - handleSelectionChange (focus update, no-op cases, programmatic skip)
//   - registerCursorFollower (setting/state gating)
// ---------------------------------------------------------------------------

import { describe, it, expect, vi, beforeEach } from "vitest"
import * as vscode from "vscode"
import { _positionInRange, _handleSelectionChange } from "../../guidance/cursorFollower.js"
import { GuidanceController } from "../../guidance/guidanceController.js"
import type { Walkthrough, WalkthroughNode, Range } from "../../walkthrough/types.js"

// ---- Helpers (same fixtures as guidanceController.test.ts) -----------------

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

/**
 * Build a mock `TextEditorSelectionChangeEvent`.
 */
function mkSelectionEvent(
  line: number,
  character: number,
  filePath: string,
  kind?: number,
): vscode.TextEditorSelectionChangeEvent {
  const pos = { line, character }
  return {
    textEditor: {
      document: {
        uri: { fsPath: filePath } as vscode.Uri,
      },
    } as unknown as vscode.TextEditor,
    selections: [
      {
        active: pos,
        anchor: pos,
        start: pos,
        end: pos,
        isEmpty: true,
        isSingleLine: true,
        isReversed: false,
        contains: () => false,
        isEqual: () => false,
        intersection: () => undefined,
        union: () => ({ start: pos, end: pos }) as unknown as vscode.Selection,
      } as unknown as vscode.Selection,
    ],
    kind: kind as unknown as vscode.TextEditorSelectionChangeKind,
  }
}

// ---- Tests: positionInRange ------------------------------------------------

describe("_positionInRange", () => {
  const range = { start: { line: 5, character: 3 }, end: { line: 8, character: 10 } }

  it("returns true when position is inside the range", () => {
    expect(_positionInRange(6, 0, range)).toBe(true)
    expect(_positionInRange(7, 5, range)).toBe(true)
  })

  it("returns true at the start boundary", () => {
    expect(_positionInRange(5, 3, range)).toBe(true)
  })

  it("returns true at the end boundary", () => {
    expect(_positionInRange(8, 10, range)).toBe(true)
  })

  it("returns false when before the start line", () => {
    expect(_positionInRange(4, 5, range)).toBe(false)
  })

  it("returns false when after the end line", () => {
    expect(_positionInRange(9, 0, range)).toBe(false)
  })

  it("returns false on start line but before start character", () => {
    expect(_positionInRange(5, 2, range)).toBe(false)
  })

  it("returns false on end line but after end character", () => {
    expect(_positionInRange(8, 11, range)).toBe(false)
  })

  it("returns true on start line at or after start character", () => {
    expect(_positionInRange(5, 3, range)).toBe(true)
    expect(_positionInRange(5, 50, range)).toBe(true) // same line, after start char
  })

  it("returns true on end line at or before end character", () => {
    expect(_positionInRange(8, 0, range)).toBe(true)
    expect(_positionInRange(8, 10, range)).toBe(true)
  })

  it("handles single-line range", () => {
    const singleLine = { start: { line: 3, character: 5 }, end: { line: 3, character: 15 } }
    expect(_positionInRange(3, 10, singleLine)).toBe(true)
    expect(_positionInRange(3, 4, singleLine)).toBe(false)
    expect(_positionInRange(3, 16, singleLine)).toBe(false)
  })
})

// ---- Tests: handleSelectionChange ------------------------------------------

describe("_handleSelectionChange", () => {
  let controller: GuidanceController

  beforeEach(() => {
    controller = new GuidanceController()
    // Set up a walkthrough with workspace-relative file paths
    controller.setWalkthrough("test-wt", mkWalkthrough())
    // Set workspace folders so path normalisation works
    const ws = vscode.workspace as unknown as {
      workspaceFolders: vscode.WorkspaceFolder[] | undefined
    }
    ws.workspaceFolders = [
      { uri: { fsPath: "/workspace" } as unknown as vscode.Uri, name: "root", index: 0 },
    ]
  })

  it("updates focus when cursor enters a different node's range", () => {
    // Controller starts focused on n1 (step 1 focus)
    expect(controller.state.focusNodeId).toBe("n1")

    // Move cursor into n2's range (src/n2.ts, line 5)
    const event = mkSelectionEvent(
      5,
      0,
      "/workspace/src/n2.ts",
      vscode.TextEditorSelectionChangeKind.Keyboard,
    )
    _handleSelectionChange(event, controller)

    expect(controller.state.focusNodeId).toBe("n2")
  })

  it("does not update focus when cursor is already on the focused node", () => {
    expect(controller.state.focusNodeId).toBe("n1")

    const changeSpy = vi.fn()
    controller.onDidChange(changeSpy)

    // Move cursor within n1's range
    const event = mkSelectionEvent(
      5,
      0,
      "/workspace/src/n1.ts",
      vscode.TextEditorSelectionChangeKind.Keyboard,
    )
    _handleSelectionChange(event, controller)

    // Focus should not change; onDidChange should not fire
    expect(controller.state.focusNodeId).toBe("n1")
    expect(changeSpy).not.toHaveBeenCalled()
  })

  it("ignores programmatic selections (TextEditorSelectionChangeKind.Command)", () => {
    expect(controller.state.focusNodeId).toBe("n1")

    const event = mkSelectionEvent(
      5,
      0,
      "/workspace/src/n2.ts",
      vscode.TextEditorSelectionChangeKind.Command,
    )
    _handleSelectionChange(event, controller)

    // Focus should not change
    expect(controller.state.focusNodeId).toBe("n1")
  })

  it("is a no-op when cursor is outside all decoration entries", () => {
    expect(controller.state.focusNodeId).toBe("n1")

    // File that doesn't match any node
    const event = mkSelectionEvent(
      5,
      0,
      "/workspace/src/unknown.ts",
      vscode.TextEditorSelectionChangeKind.Mouse,
    )
    _handleSelectionChange(event, controller)

    expect(controller.state.focusNodeId).toBe("n1")
  })

  it("is a no-op when no walkthrough is active", () => {
    controller.clear()

    const event = mkSelectionEvent(
      5,
      0,
      "/workspace/src/n1.ts",
      vscode.TextEditorSelectionChangeKind.Keyboard,
    )

    // Should not throw
    expect(() => _handleSelectionChange(event, controller)).not.toThrow()
  })

  it("handles mouse selections the same as keyboard", () => {
    expect(controller.state.focusNodeId).toBe("n1")

    const event = mkSelectionEvent(
      5,
      0,
      "/workspace/src/n2.ts",
      vscode.TextEditorSelectionChangeKind.Mouse,
    )
    _handleSelectionChange(event, controller)

    expect(controller.state.focusNodeId).toBe("n2")
  })

  it("handles undefined kind (external selection change)", () => {
    expect(controller.state.focusNodeId).toBe("n1")

    // kind = undefined — should still process (only Command is skipped)
    const event = mkSelectionEvent(5, 0, "/workspace/src/n2.ts")
    _handleSelectionChange(event, controller)

    expect(controller.state.focusNodeId).toBe("n2")
  })
})
