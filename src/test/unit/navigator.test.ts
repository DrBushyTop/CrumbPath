// ---------------------------------------------------------------------------
// Unit tests: Navigator module
// Spec: docs/walkthrough-extension/verification-plan.md#L64
//
// Tests navigation to walkthrough nodes with range-first + symbol fallback.
// Uses the vscode mock to verify correct API calls.
// ---------------------------------------------------------------------------

import { describe, it, expect, beforeEach } from "vitest"
import {
  _resetMockState,
  _setCommandResult,
  _setOpenTextDocumentHandler,
  _getLastShownDocument,
  _getLastShowOptions,
  _getLastRevealedRange,
  Range as MockRange,
  SymbolKind,
} from "./__mocks__/vscode.js"

import type { WalkthroughNode } from "../../walkthrough/types.js"

// We import vscode indirectly through the navigator module (aliased to mock)
import { navigateToNode } from "../../navigator/navigator.js"

// ---- Helpers --------------------------------------------------------------

/** Create a minimal walkthrough node for testing. */
function makeNode(overrides: Partial<WalkthroughNode> = {}): WalkthroughNode {
  return {
    id: "test-node",
    kind: "function",
    label: "Test Function",
    file: "src/example.ts",
    ...overrides,
  }
}

/** Create a mock workspace root URI. */
function workspaceRoot(): import("vscode").Uri {
  // The mock Uri.joinPath will concatenate paths with /
  return {
    fsPath: "/workspace",
    toString: () => "/workspace",
    scheme: "file",
    path: "/workspace",
  } as unknown as import("vscode").Uri
}

type ShowTextDocumentOptionsLike = {
  selection?: {
    start: { line: number }
    end: { line: number }
  }
}

type VscodeRangeLike = {
  start: { line: number }
}

/** Create a mock DocumentSymbol (matching the VS Code shape). */
function makeDocumentSymbol(
  name: string,
  kind: number,
  startLine: number,
  endLine: number,
  children: unknown[] = [],
) {
  return {
    name,
    kind,
    range: new MockRange(startLine, 0, endLine, 0),
    selectionRange: new MockRange(startLine, 0, startLine, name.length),
    detail: "",
    children,
  }
}

// ---- Tests ----------------------------------------------------------------

describe("Navigator", () => {
  beforeEach(() => {
    _resetMockState()
  })

  // -- No file on node ------------------------------------------------------

  it("returns no-file when node has no file property", async () => {
    const node = makeNode({ file: undefined })
    const result = await navigateToNode(node, workspaceRoot())
    expect(result.status).toBe("no-file")
    if (result.status === "no-file") {
      expect(result.nodeId).toBe("test-node")
    }
  })

  // -- File not found -------------------------------------------------------

  it("returns file-not-found when openTextDocument throws", async () => {
    _setOpenTextDocumentHandler(() => {
      throw new Error("File not found")
    })

    const node = makeNode({ file: "src/missing.ts" })
    const result = await navigateToNode(node, workspaceRoot())
    expect(result.status).toBe("file-not-found")
    if (result.status === "file-not-found") {
      expect(result.file).toBe("src/missing.ts")
    }
  })

  // -- Range-first navigation -----------------------------------------------

  it("navigates by range when range is present and usable", async () => {
    const node = makeNode({
      range: {
        start: { line: 5, character: 0 },
        end: { line: 10, character: 0 },
      },
    })

    // Mock document with enough lines
    _setOpenTextDocumentHandler((uri) => ({
      uri,
      lineCount: 100,
      getText: () => "",
    }))

    const result = await navigateToNode(node, workspaceRoot())

    expect(result.status).toBe("ok")
    if (result.status === "ok") {
      expect(result.method).toBe("range")
    }

    // Verify showTextDocument was called with selection
    const opts = _getLastShowOptions() as unknown as ShowTextDocumentOptionsLike
    expect(opts).toBeDefined()
    expect(opts.selection).toBeDefined()
    expect(opts.selection!.start.line).toBe(5)
    expect(opts.selection!.end.line).toBe(10)

    // Verify revealRange was called
    const revealed = _getLastRevealedRange() as unknown as VscodeRangeLike
    expect(revealed).toBeDefined()
    expect(revealed.start.line).toBe(5)
  })

  // -- Stale range triggers symbol fallback ---------------------------------

  it("falls back to symbol lookup when range is out of bounds", async () => {
    const node = makeNode({
      range: {
        start: { line: 500, character: 0 },
        end: { line: 510, character: 0 },
      },
      symbol: { name: "handleLogin", kind: "Function" },
    })

    // Document has only 50 lines
    _setOpenTextDocumentHandler((uri) => ({
      uri,
      lineCount: 50,
      getText: () => "",
    }))

    // Symbol provider returns matching symbol
    _setCommandResult("vscode.executeDocumentSymbolProvider", [
      makeDocumentSymbol("handleLogin", SymbolKind.Function, 10, 20),
    ])

    const result = await navigateToNode(node, workspaceRoot())

    expect(result.status).toBe("ok")
    if (result.status === "ok") {
      expect(result.method).toBe("symbol")
    }

    // Selection should be at the symbol's selectionRange
    const opts = _getLastShowOptions() as unknown as ShowTextDocumentOptionsLike
    expect(opts.selection!.start.line).toBe(10)
  })

  // -- Zero-span range triggers fallback ------------------------------------

  it("falls back to symbol when range is zero-span sentinel (0:0–0:0)", async () => {
    const node = makeNode({
      range: {
        start: { line: 0, character: 0 },
        end: { line: 0, character: 0 },
      },
      symbol: { name: "doWork" },
    })

    _setOpenTextDocumentHandler((uri) => ({
      uri,
      lineCount: 100,
      getText: () => "",
    }))

    _setCommandResult("vscode.executeDocumentSymbolProvider", [
      makeDocumentSymbol("doWork", SymbolKind.Function, 3, 8),
    ])

    const result = await navigateToNode(node, workspaceRoot())

    expect(result.status).toBe("ok")
    if (result.status === "ok") {
      expect(result.method).toBe("symbol")
    }
  })

  // -- No range, no symbol: opens file at top --------------------------------

  it("opens file at top when neither range nor symbol is available", async () => {
    const node = makeNode({
      range: undefined,
      symbol: undefined,
    })

    _setOpenTextDocumentHandler((uri) => ({
      uri,
      lineCount: 100,
      getText: () => "",
    }))

    const result = await navigateToNode(node, workspaceRoot())

    expect(result.status).toBe("ok")
    if (result.status === "ok") {
      expect(result.method).toBe("fallback")
    }
  })

  // -- Symbol not found in document -----------------------------------------

  it("returns symbol-not-found when symbol lookup yields no match", async () => {
    const node = makeNode({
      range: undefined,
      symbol: { name: "nonExistentFunction" },
    })

    _setOpenTextDocumentHandler((uri) => ({
      uri,
      lineCount: 100,
      getText: () => "",
    }))

    // Symbol provider returns symbols but none match
    _setCommandResult("vscode.executeDocumentSymbolProvider", [
      makeDocumentSymbol("otherFunction", SymbolKind.Function, 1, 5),
    ])

    const result = await navigateToNode(node, workspaceRoot())

    expect(result.status).toBe("symbol-not-found")
    if (result.status === "symbol-not-found") {
      expect(result.symbol.name).toBe("nonExistentFunction")
    }
  })

  // -- Symbol provider returns nothing --------------------------------------

  it("returns symbol-not-found when symbol provider returns empty", async () => {
    const node = makeNode({
      range: undefined,
      symbol: { name: "someFunc" },
    })

    _setOpenTextDocumentHandler((uri) => ({
      uri,
      lineCount: 100,
      getText: () => "",
    }))

    _setCommandResult("vscode.executeDocumentSymbolProvider", [])

    const result = await navigateToNode(node, workspaceRoot())

    expect(result.status).toBe("symbol-not-found")
  })

  // -- Best symbol match with kind + containerName --------------------------

  it("picks the best match when multiple symbols share the same name", async () => {
    const node = makeNode({
      range: undefined,
      symbol: {
        name: "render",
        kind: "Method",
        containerName: "UserProfile",
      },
    })

    _setOpenTextDocumentHandler((uri) => ({
      uri,
      lineCount: 200,
      getText: () => "",
    }))

    // Return nested symbols: a class with a method
    const classSymbol = makeDocumentSymbol(
      "UserProfile",
      SymbolKind.Class,
      10,
      50,
      [
        makeDocumentSymbol("render", SymbolKind.Method, 20, 30),
      ],
    )
    const otherRender = makeDocumentSymbol("render", SymbolKind.Function, 60, 70)

    _setCommandResult("vscode.executeDocumentSymbolProvider", [
      classSymbol,
      otherRender,
    ])

    const result = await navigateToNode(node, workspaceRoot())

    expect(result.status).toBe("ok")
    if (result.status === "ok") {
      expect(result.method).toBe("symbol")
    }

    // Should pick the render inside UserProfile (line 20), not the standalone one (line 60)
    const opts = _getLastShowOptions() as unknown as ShowTextDocumentOptionsLike
    expect(opts.selection!.start.line).toBe(20)
  })

  // -- Symbol provider returns undefined ------------------------------------

  it("returns symbol-not-found when symbol provider returns undefined", async () => {
    const node = makeNode({
      range: undefined,
      symbol: { name: "someFunc" },
    })

    _setOpenTextDocumentHandler((uri) => ({
      uri,
      lineCount: 100,
      getText: () => "",
    }))

    // Simulate a language that doesn't provide document symbols
    _setCommandResult("vscode.executeDocumentSymbolProvider", undefined)

    const result = await navigateToNode(node, workspaceRoot())

    expect(result.status).toBe("symbol-not-found")
  })

  // -- Range exactly at lineCount boundary ----------------------------------

  it("falls back when range start equals document lineCount", async () => {
    const node = makeNode({
      range: {
        start: { line: 50, character: 0 },
        end: { line: 55, character: 0 },
      },
      symbol: { name: "boundaryFunc" },
    })

    // Document has exactly 50 lines, so line 50 is out of bounds
    _setOpenTextDocumentHandler((uri) => ({
      uri,
      lineCount: 50,
      getText: () => "",
    }))

    _setCommandResult("vscode.executeDocumentSymbolProvider", [
      makeDocumentSymbol("boundaryFunc", SymbolKind.Function, 5, 10),
    ])

    const result = await navigateToNode(node, workspaceRoot())

    expect(result.status).toBe("ok")
    if (result.status === "ok") {
      expect(result.method).toBe("symbol")
    }
  })

  // -- Dig-in mode: viewColumn and preserveFocus ----------------------------

  describe("split-view display options", () => {
    it("passes viewColumn and preserveFocus to showTextDocument", async () => {
      const node = makeNode({
        range: {
          start: { line: 5, character: 0 },
          end: { line: 10, character: 0 },
        },
      })

      _setOpenTextDocumentHandler((uri) => ({
        uri,
        lineCount: 100,
        getText: () => "",
      }))

      const result = await navigateToNode(node, workspaceRoot(), undefined, {
        viewColumn: -2 as import("vscode").ViewColumn, // ViewColumn.Beside
        preserveFocus: true,
      })

      expect(result.status).toBe("ok")
      if (result.status === "ok") {
        expect(result.method).toBe("range")
      }

      const opts = _getLastShowOptions() as unknown as {
        selection?: unknown
        viewColumn?: number
        preserveFocus?: boolean
      }
      expect(opts).toBeDefined()
      expect(opts.viewColumn).toBe(-2)
      expect(opts.preserveFocus).toBe(true)
    })

    it("defaults to preserveFocus=false when no display options given", async () => {
      const node = makeNode({
        range: {
          start: { line: 5, character: 0 },
          end: { line: 10, character: 0 },
        },
      })

      _setOpenTextDocumentHandler((uri) => ({
        uri,
        lineCount: 100,
        getText: () => "",
      }))

      await navigateToNode(node, workspaceRoot())

      const opts = _getLastShowOptions() as unknown as {
        preserveFocus?: boolean
        viewColumn?: number
      }
      expect(opts.preserveFocus).toBe(false)
      expect(opts.viewColumn).toBeUndefined()
    })
  })
})
