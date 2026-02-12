// ---------------------------------------------------------------------------
// Unit tests for parseWalkthroughJson (task 1.2)
// Spec: docs/walkthrough-extension/verification-plan.md#L33
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import {
  parseWalkthroughJson,
  WalkthroughValidationError,
} from "../../walkthrough/parseWalkthrough.js"
import type { Walkthrough } from "../../walkthrough/types.js"

// ---------------------------------------------------------------------------
// Helpers – minimal valid fixtures
// ---------------------------------------------------------------------------

/** Smallest possible valid walkthrough JSON. */
function minimalValid(): Record<string, unknown> {
  return {
    version: "1",
    createdAt: "2025-01-01T00:00:00Z",
    createdBy: { tool: "opencode" },
    prompt: "Explain the login flow",
    nodes: [
      { id: "n1", kind: "function", label: "login" },
    ],
    edges: [],
    steps: [
      {
        id: "s1",
        title: "Step 1",
        nodeIds: ["n1"],
        narrationMd: "This is **step 1**.",
      },
    ],
  }
}

/** A fully populated walkthrough with all optional fields. */
function fullyPopulated(): Record<string, unknown> {
  return {
    version: "1",
    createdAt: "2025-06-01T12:00:00Z",
    createdBy: { tool: "opencode", model: "gpt-4", extensionVersion: "0.1.0" },
    prompt: "Show me the auth flow",
    workspaceFingerprint: {
      gitHead: "abc1234",
      lockfiles: { "bun.lock": "deadbeef" },
      tsconfig: "hash123",
    },
    nodes: [
      {
        id: "n1",
        kind: "handler",
        label: "POST /login",
        file: "src/routes/login.ts",
        range: { start: { line: 10, character: 0 }, end: { line: 30, character: 1 } },
        symbol: { name: "handleLogin", kind: "function", containerName: "loginRouter" },
        language: "typescript",
        tags: ["api", "auth"],
        fingerprint: {
          textHash: "abc",
          gitBlob: "def",
          rangeHash: "ghi",
          createdAt: "2025-06-01T12:00:00Z",
          outgoingEdgeHash: "jkl",
          incomingEdgeHash: "mno",
        },
      },
      {
        id: "n2",
        kind: "query",
        label: "SELECT user",
      },
    ],
    edges: [
      {
        from: "n1",
        to: "n2",
        type: "queries",
        evidence: {
          callsite: {
            file: "src/routes/login.ts",
            range: { start: { line: 15, character: 4 }, end: { line: 15, character: 30 } },
            textSnippet: "db.query(...)",
          },
          symbolResolution: { fromSymbol: "handleLogin", toSymbol: "userQuery" },
          heuristic: { ruleId: "grep-match", confidence: "low" },
        },
      },
    ],
    steps: [
      {
        id: "s1",
        title: "Receive the request",
        nodeIds: ["n1"],
        narrationMd: "The handler receives a POST request.",
        checkpoints: ["Request body is validated"],
      },
      {
        id: "s2",
        title: "Query the database",
        nodeIds: ["n1", "n2"],
        narrationMd: "A database query looks up the user.",
      },
    ],
    analysisContext: {
      inventory: {
        languages: ["typescript"],
        frameworkHints: ["express"],
        entrypointCandidates: [{ kind: "route", file: "src/routes/login.ts", symbol: "router", reason: "exported router" }],
        dbHints: ["pg"],
      },
      graphStats: { nodes: 2, edges: 1, maxDepth: 2, entryCount: 1 },
      selectionRationale: "Auth is the most critical flow.",
      sourceFiles: ["src/routes/login.ts"],
    },
  }
}

// ---------------------------------------------------------------------------
// Happy-path tests
// ---------------------------------------------------------------------------

describe("parseWalkthroughJson – valid inputs", () => {
  it("parses a minimal valid walkthrough", () => {
    const wt = parseWalkthroughJson(minimalValid())
    expect(wt.version).toBe("1")
    expect(wt.nodes).toHaveLength(1)
    expect(wt.edges).toHaveLength(0)
    expect(wt.steps).toHaveLength(1)
  })

  it("parses a fully populated walkthrough", () => {
    const wt = parseWalkthroughJson(fullyPopulated())
    expect(wt.nodes).toHaveLength(2)
    expect(wt.edges).toHaveLength(1)
    expect(wt.steps).toHaveLength(2)
    expect(wt.analysisContext?.graphStats?.nodes).toBe(2)
    expect(wt.workspaceFingerprint?.gitHead).toBe("abc1234")
  })

  it("returns a strongly typed Walkthrough", () => {
    const wt: Walkthrough = parseWalkthroughJson(minimalValid())
    // TypeScript compile-time check: accessing typed fields
    const _id: string = wt.nodes[0].id
    const _kind: string = wt.nodes[0].kind
    expect(_id).toBe("n1")
    expect(_kind).toBe("function")
  })
})

// ---------------------------------------------------------------------------
// Rejection tests – structural
// ---------------------------------------------------------------------------

describe("parseWalkthroughJson – rejects invalid inputs", () => {
  it("rejects null", () => {
    expect(() => parseWalkthroughJson(null)).toThrow(WalkthroughValidationError)
  })

  it("rejects a string", () => {
    expect(() => parseWalkthroughJson("not json")).toThrow(WalkthroughValidationError)
  })

  it("rejects an empty object", () => {
    expect(() => parseWalkthroughJson({})).toThrow(WalkthroughValidationError)
  })

  it("rejects when required top-level fields are missing", () => {
    const data = { version: "1" } // missing everything else
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects empty nodes array", () => {
    const data = { ...minimalValid(), nodes: [] }
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects empty steps array", () => {
    const data = { ...minimalValid(), steps: [] }
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })
})

// ---------------------------------------------------------------------------
// Rejection tests – type mismatches (line/character must be numbers, etc.)
// ---------------------------------------------------------------------------

describe("parseWalkthroughJson – type checking", () => {
  it("rejects string line numbers", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].range = {
      start: { line: "10", character: 0 },
      end: { line: 20, character: 1 },
    }
    try {
      parseWalkthroughJson(data)
      expect.fail("should have thrown")
    } catch (err) {
      expect(err).toBeInstanceOf(WalkthroughValidationError)
      const ve = err as WalkthroughValidationError
      expect(ve.issues.some((i) => i.path.includes("line"))).toBe(true)
    }
  })

  it("rejects float line numbers", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].range = {
      start: { line: 1.5, character: 0 },
      end: { line: 2, character: 0 },
    }
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects negative character values", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].range = {
      start: { line: 0, character: -1 },
      end: { line: 0, character: 5 },
    }
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects non-array nodes", () => {
    const data = { ...minimalValid(), nodes: "not-an-array" }
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects non-array edges", () => {
    const data = { ...minimalValid(), edges: 42 }
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects non-array steps", () => {
    const data = { ...minimalValid(), steps: {} }
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects non-array nodeIds in a step", () => {
    const data = minimalValid()
    ;(data.steps as Record<string, unknown>[])[0].nodeIds = "n1"
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects empty nodeIds in a step", () => {
    const data = minimalValid()
    ;(data.steps as Record<string, unknown>[])[0].nodeIds = []
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })
})

// ---------------------------------------------------------------------------
// Rejection tests – enum values
// ---------------------------------------------------------------------------

describe("parseWalkthroughJson – enum validation", () => {
  it("rejects unknown node kind", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].kind = "widget"
    try {
      parseWalkthroughJson(data)
      expect.fail("should have thrown")
    } catch (err) {
      expect(err).toBeInstanceOf(WalkthroughValidationError)
      const ve = err as WalkthroughValidationError
      expect(ve.issues.some((i) => i.path.includes("kind"))).toBe(true)
    }
  })

  it("rejects unknown edge type", () => {
    const data = minimalValid()
    data.edges = [{ from: "n1", to: "n1", type: "teleports" }]
    try {
      parseWalkthroughJson(data)
      expect.fail("should have thrown")
    } catch (err) {
      expect(err).toBeInstanceOf(WalkthroughValidationError)
      const ve = err as WalkthroughValidationError
      expect(ve.issues.some((i) => i.path.includes("type"))).toBe(true)
    }
  })
})

// ---------------------------------------------------------------------------
// Error message quality
// ---------------------------------------------------------------------------

describe("parseWalkthroughJson – error message quality", () => {
  it("includes file name when provided", () => {
    try {
      parseWalkthroughJson({}, "auth-flow.json")
      expect.fail("should have thrown")
    } catch (err) {
      expect(err).toBeInstanceOf(WalkthroughValidationError)
      const ve = err as WalkthroughValidationError
      expect(ve.message).toContain("auth-flow.json")
      expect(ve.fileName).toBe("auth-flow.json")
    }
  })

  it("includes JSON path in issues", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].kind = 123
    try {
      parseWalkthroughJson(data)
      expect.fail("should have thrown")
    } catch (err) {
      const ve = err as WalkthroughValidationError
      // Path should contain nodes[0].kind or similar
      expect(ve.issues.some((i) => i.path.includes("nodes") && i.path.includes("kind"))).toBe(true)
    }
  })

  it("reports multiple errors at once", () => {
    const data = minimalValid()
    // Break multiple fields
    data.version = ""
    data.prompt = ""
    ;(data.nodes as Record<string, unknown>[])[0].id = ""
    try {
      parseWalkthroughJson(data)
      expect.fail("should have thrown")
    } catch (err) {
      const ve = err as WalkthroughValidationError
      expect(ve.issues.length).toBeGreaterThanOrEqual(3)
    }
  })

  it("error count is shown in message header", () => {
    try {
      parseWalkthroughJson({})
      expect.fail("should have thrown")
    } catch (err) {
      const ve = err as WalkthroughValidationError
      // Should say something like "(5 errors):"
      expect(ve.message).toMatch(/\(\d+ errors?\):/)
    }
  })

  it("singular 'error' for exactly one issue", () => {
    // Break exactly one thing: make version empty string
    const data = minimalValid()
    data.version = ""
    try {
      parseWalkthroughJson(data)
      expect.fail("should have thrown")
    } catch (err) {
      const ve = err as WalkthroughValidationError
      if (ve.issues.length === 1) {
        expect(ve.message).toContain("(1 error):")
      }
    }
  })
})

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------

describe("parseWalkthroughJson – edge cases", () => {
  it("accepts all valid node kinds", () => {
    const kinds = ["component", "route", "handler", "function", "query", "table", "job", "topic"]
    for (const kind of kinds) {
      const data = minimalValid()
      ;(data.nodes as Record<string, unknown>[])[0].kind = kind
      expect(() => parseWalkthroughJson(data)).not.toThrow()
    }
  })

  it("accepts all valid edge types", () => {
    const types = [
      "calls", "renders", "handles", "queries", "writes",
      "publishes", "subscribes", "redirects", "validates", "maps",
    ]
    for (const type of types) {
      const data = minimalValid()
      data.edges = [{ from: "n1", to: "n1", type }]
      expect(() => parseWalkthroughJson(data)).not.toThrow()
    }
  })

  it("allows optional fields to be absent", () => {
    // Minimal valid already omits all optionals – should parse fine
    const wt = parseWalkthroughJson(minimalValid())
    expect(wt.workspaceFingerprint).toBeUndefined()
    expect(wt.analysisContext).toBeUndefined()
    expect(wt.nodes[0].file).toBeUndefined()
    expect(wt.nodes[0].range).toBeUndefined()
    expect(wt.nodes[0].symbol).toBeUndefined()
    expect(wt.nodes[0].tags).toBeUndefined()
    expect(wt.nodes[0].fingerprint).toBeUndefined()
  })

  it("rejects graphStats with negative values", () => {
    const data = fullyPopulated()
    ;(data.analysisContext as Record<string, unknown>).graphStats = {
      nodes: -1,
      edges: 0,
      maxDepth: 0,
      entryCount: 0,
    }
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects graphStats with float values", () => {
    const data = fullyPopulated()
    ;(data.analysisContext as Record<string, unknown>).graphStats = {
      nodes: 1.5,
      edges: 0,
      maxDepth: 0,
      entryCount: 0,
    }
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })
})

// ---------------------------------------------------------------------------
// Editor guidance UX fields (backwards compatible optional fields)
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L43
// ---------------------------------------------------------------------------

describe("parseWalkthroughJson – editor guidance UX fields", () => {
  // -- Node targets ---------------------------------------------------------

  it("accepts nodes with definition targets", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].targets = [
      {
        type: "definition",
        file: "src/login.ts",
        range: { start: { line: 5, character: 0 }, end: { line: 10, character: 1 } },
        symbol: { name: "handleLogin", kind: "function" },
      },
    ]
    const wt = parseWalkthroughJson(data)
    expect(wt.nodes[0].targets).toHaveLength(1)
    expect(wt.nodes[0].targets![0].type).toBe("definition")
  })

  it("accepts nodes with callsite targets", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].targets = [
      {
        type: "callsite",
        file: "src/app.ts",
        range: { start: { line: 20, character: 4 }, end: { line: 20, character: 30 } },
        edgeId: "e1",
        textSnippet: "login(req, res)",
      },
    ]
    const wt = parseWalkthroughJson(data)
    expect(wt.nodes[0].targets![0].type).toBe("callsite")
  })

  it("accepts nodes with related targets", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].targets = [
      {
        type: "related",
        file: "src/types.ts",
        range: { start: { line: 0, character: 0 }, end: { line: 5, character: 0 } },
        reason: "Type definition used by the handler",
      },
    ]
    const wt = parseWalkthroughJson(data)
    expect(wt.nodes[0].targets![0].type).toBe("related")
  })

  it("accepts nodes with mixed target types", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].targets = [
      {
        type: "definition",
        file: "src/login.ts",
        range: { start: { line: 5, character: 0 }, end: { line: 10, character: 1 } },
      },
      {
        type: "callsite",
        file: "src/app.ts",
        range: { start: { line: 20, character: 4 }, end: { line: 20, character: 30 } },
      },
      {
        type: "related",
        file: "src/types.ts",
        range: { start: { line: 0, character: 0 }, end: { line: 5, character: 0 } },
        reason: "Type definition",
      },
    ]
    const wt = parseWalkthroughJson(data)
    expect(wt.nodes[0].targets).toHaveLength(3)
  })

  it("rejects targets with unknown type", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].targets = [
      {
        type: "unknown",
        file: "src/login.ts",
        range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } },
      },
    ]
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects related target without reason", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].targets = [
      {
        type: "related",
        file: "src/types.ts",
        range: { start: { line: 0, character: 0 }, end: { line: 5, character: 0 } },
        // missing required "reason"
      },
    ]
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects targets with missing file", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].targets = [
      {
        type: "definition",
        // missing "file"
        range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } },
      },
    ]
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  // -- Node summaryMd -------------------------------------------------------

  it("accepts nodes with summaryMd", () => {
    const data = minimalValid()
    ;(data.nodes as Record<string, unknown>[])[0].summaryMd = "Handles the login POST request."
    const wt = parseWalkthroughJson(data)
    expect(wt.nodes[0].summaryMd).toBe("Handles the login POST request.")
  })

  // -- Edge id --------------------------------------------------------------

  it("accepts edges with stable id", () => {
    const data = minimalValid()
    data.edges = [
      { id: "e1", from: "n1", to: "n1", type: "calls" },
    ]
    const wt = parseWalkthroughJson(data)
    expect(wt.edges[0].id).toBe("e1")
  })

  it("accepts edges without id (backwards compat)", () => {
    const data = minimalValid()
    data.edges = [
      { from: "n1", to: "n1", type: "calls" },
    ]
    const wt = parseWalkthroughJson(data)
    expect(wt.edges[0].id).toBeUndefined()
  })

  // -- Step focus -----------------------------------------------------------

  it("accepts steps with focus", () => {
    const data = minimalValid()
    ;(data.steps as Record<string, unknown>[])[0].focus = {
      primaryNodeId: "n1",
      mode: "definition",
    }
    const wt = parseWalkthroughJson(data)
    expect(wt.steps[0].focus?.primaryNodeId).toBe("n1")
    expect(wt.steps[0].focus?.mode).toBe("definition")
  })

  it("accepts steps with focus mode callsite", () => {
    const data = minimalValid()
    ;(data.steps as Record<string, unknown>[])[0].focus = {
      primaryNodeId: "n1",
      mode: "callsite",
    }
    const wt = parseWalkthroughJson(data)
    expect(wt.steps[0].focus?.mode).toBe("callsite")
  })

  it("accepts steps with focus mode both", () => {
    const data = minimalValid()
    ;(data.steps as Record<string, unknown>[])[0].focus = {
      primaryNodeId: "n1",
      mode: "both",
    }
    const wt = parseWalkthroughJson(data)
    expect(wt.steps[0].focus?.mode).toBe("both")
  })

  it("accepts steps with focus without mode (optional)", () => {
    const data = minimalValid()
    ;(data.steps as Record<string, unknown>[])[0].focus = {
      primaryNodeId: "n1",
    }
    const wt = parseWalkthroughJson(data)
    expect(wt.steps[0].focus?.primaryNodeId).toBe("n1")
    expect(wt.steps[0].focus?.mode).toBeUndefined()
  })

  it("rejects focus with invalid mode", () => {
    const data = minimalValid()
    ;(data.steps as Record<string, unknown>[])[0].focus = {
      primaryNodeId: "n1",
      mode: "invalid",
    }
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects focus with empty primaryNodeId", () => {
    const data = minimalValid()
    ;(data.steps as Record<string, unknown>[])[0].focus = {
      primaryNodeId: "",
    }
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  // -- Step substeps --------------------------------------------------------

  it("accepts steps with substeps", () => {
    const data = minimalValid()
    ;(data.steps as Record<string, unknown>[])[0].substeps = [
      { title: "Look at the handler", nodeId: "n1", preferTargetType: "definition" },
      { nodeId: "n1", preferTargetType: "callsite" },
      { nodeId: "n1" },
    ]
    const wt = parseWalkthroughJson(data)
    expect(wt.steps[0].substeps).toHaveLength(3)
    expect(wt.steps[0].substeps![0].title).toBe("Look at the handler")
    expect(wt.steps[0].substeps![0].preferTargetType).toBe("definition")
    expect(wt.steps[0].substeps![2].preferTargetType).toBeUndefined()
  })

  it("rejects substeps with invalid preferTargetType", () => {
    const data = minimalValid()
    ;(data.steps as Record<string, unknown>[])[0].substeps = [
      { nodeId: "n1", preferTargetType: "both" }, // "both" is not valid for substeps
    ]
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  it("rejects substeps with empty nodeId", () => {
    const data = minimalValid()
    ;(data.steps as Record<string, unknown>[])[0].substeps = [
      { nodeId: "" },
    ]
    expect(() => parseWalkthroughJson(data)).toThrow(WalkthroughValidationError)
  })

  // -- Backwards compatibility ----------------------------------------------

  it("still parses minimal valid walkthrough without any new fields", () => {
    const wt = parseWalkthroughJson(minimalValid())
    expect(wt.nodes[0].targets).toBeUndefined()
    expect(wt.nodes[0].summaryMd).toBeUndefined()
    expect(wt.steps[0].focus).toBeUndefined()
    expect(wt.steps[0].substeps).toBeUndefined()
  })

  it("still parses fully populated walkthrough without new fields", () => {
    const wt = parseWalkthroughJson(fullyPopulated())
    expect(wt.nodes).toHaveLength(2)
    expect(wt.edges).toHaveLength(1)
  })

  it("parses a walkthrough with all new UX fields combined", () => {
    const data = fullyPopulated()
    // Add targets and summaryMd to first node
    ;(data.nodes as Record<string, unknown>[])[0].targets = [
      {
        type: "definition",
        file: "src/routes/login.ts",
        range: { start: { line: 10, character: 0 }, end: { line: 30, character: 1 } },
        symbol: { name: "handleLogin", kind: "function" },
      },
      {
        type: "callsite",
        file: "src/app.ts",
        range: { start: { line: 5, character: 2 }, end: { line: 5, character: 20 } },
        edgeId: "e1",
        textSnippet: "router.post('/login', handleLogin)",
      },
    ]
    ;(data.nodes as Record<string, unknown>[])[0].summaryMd =
      "Handles POST /login and validates credentials."
    // Add edge id
    ;(data.edges as Record<string, unknown>[])[0].id = "e1"
    // Add focus and substeps to first step
    ;(data.steps as Record<string, unknown>[])[0].focus = {
      primaryNodeId: "n1",
      mode: "definition",
    }
    ;(data.steps as Record<string, unknown>[])[0].substeps = [
      { title: "Handler definition", nodeId: "n1", preferTargetType: "definition" },
      { title: "Call site in app", nodeId: "n1", preferTargetType: "callsite" },
    ]

    const wt = parseWalkthroughJson(data)
    expect(wt.nodes[0].targets).toHaveLength(2)
    expect(wt.nodes[0].summaryMd).toContain("Handles POST")
    expect(wt.edges[0].id).toBe("e1")
    expect(wt.steps[0].focus?.primaryNodeId).toBe("n1")
    expect(wt.steps[0].focus?.mode).toBe("definition")
    expect(wt.steps[0].substeps).toHaveLength(2)
  })
})
