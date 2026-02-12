// ---------------------------------------------------------------------------
// Unit tests: mermaidGraph – Mermaid flowchart + ASCII fallback generation.
//
// Spec: docs/walkthrough-extension/walkthrough-format.md#L104
//       docs/walkthrough-extension/walkthrough-format.md#L153
//       docs/walkthrough-extension/verification-plan.md#L33
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import {
  generateMermaidFlowchart,
  generateAsciiGraph,
  toMermaidId,
  sanitiseLabel,
  groupByTag,
} from "../../webview/mermaidGraph.js"
import type { WalkthroughNode, WalkthroughEdge } from "../../walkthrough/types.js"

// ---- Test fixtures --------------------------------------------------------

function makeNode(overrides: Partial<WalkthroughNode> = {}): WalkthroughNode {
  return {
    id: "n1",
    kind: "function",
    label: "MyFunction",
    ...overrides,
  }
}

function makeEdge(overrides: Partial<WalkthroughEdge> = {}): WalkthroughEdge {
  return {
    from: "n1",
    to: "n2",
    type: "calls",
    ...overrides,
  }
}

// ---- toMermaidId ----------------------------------------------------------

describe("toMermaidId", () => {
  it("passes through simple alphanumeric IDs", () => {
    expect(toMermaidId("n1")).toBe("n1")
    expect(toMermaidId("node_42")).toBe("node_42")
  })

  it("replaces special characters with underscores", () => {
    expect(toMermaidId("node.foo")).toBe("node_foo")
    expect(toMermaidId("my/node#1")).toBe("my_node_1")
  })

  it("preserves hyphens", () => {
    expect(toMermaidId("my-node")).toBe("my-node")
  })
})

// ---- sanitiseLabel --------------------------------------------------------

describe("sanitiseLabel", () => {
  it("escapes double quotes", () => {
    expect(sanitiseLabel('say "hello"')).toBe("say #quot;hello#quot;")
  })

  it("escapes angle brackets", () => {
    expect(sanitiseLabel("<div>")).toBe("&lt;div&gt;")
  })

  it("passes through plain text unchanged", () => {
    expect(sanitiseLabel("Hello World")).toBe("Hello World")
  })
})

// ---- groupByTag -----------------------------------------------------------

describe("groupByTag", () => {
  it("groups nodes by their first tag", () => {
    const nodes: WalkthroughNode[] = [
      makeNode({ id: "n1", tags: ["frontend"] }),
      makeNode({ id: "n2", tags: ["api"] }),
      makeNode({ id: "n3", tags: ["frontend"] }),
    ]
    const groups = groupByTag(nodes)
    expect(groups.get("frontend")?.length).toBe(2)
    expect(groups.get("api")?.length).toBe(1)
  })

  it("puts untagged nodes into 'ungrouped'", () => {
    const nodes: WalkthroughNode[] = [
      makeNode({ id: "n1", tags: undefined }),
      makeNode({ id: "n2", tags: [] }),
    ]
    const groups = groupByTag(nodes)
    expect(groups.get("ungrouped")?.length).toBe(2)
  })
})

// ---- generateMermaidFlowchart ---------------------------------------------

describe("generateMermaidFlowchart", () => {
  it("generates a basic flowchart with no tags", () => {
    const nodes: WalkthroughNode[] = [
      makeNode({ id: "n1", label: "Func A" }),
      makeNode({ id: "n2", label: "Func B" }),
    ]
    const edges: WalkthroughEdge[] = [makeEdge()]

    const result = generateMermaidFlowchart(nodes, edges)

    expect(result).toContain("flowchart LR")
    expect(result).toContain('n1["Func A"]')
    expect(result).toContain('n2["Func B"]')
    expect(result).toContain("n1 -->|calls| n2")
    // No subgraphs when all ungrouped
    expect(result).not.toContain("subgraph")
  })

  it("generates subgraphs when nodes have tags", () => {
    const nodes: WalkthroughNode[] = [
      makeNode({ id: "fe1", label: "LoginForm", tags: ["frontend"] }),
      makeNode({ id: "api1", label: "POST /login", tags: ["api"] }),
    ]
    const edges: WalkthroughEdge[] = [
      makeEdge({ from: "fe1", to: "api1", type: "calls" }),
    ]

    const result = generateMermaidFlowchart(nodes, edges)

    expect(result).toContain("flowchart LR")
    expect(result).toContain("subgraph Frontend")
    expect(result).toContain("subgraph Api")
    expect(result).toContain('fe1["LoginForm"]')
    expect(result).toContain('api1["POST /login"]')
    expect(result).toContain("fe1 -->|calls| api1")
  })

  it("renders query/table nodes as cylinders", () => {
    const nodes: WalkthroughNode[] = [
      makeNode({ id: "q1", kind: "query", label: "SELECT user" }),
    ]

    const result = generateMermaidFlowchart(nodes, [])

    expect(result).toContain('q1[("SELECT user")]')
  })

  it("uses stable node IDs", () => {
    const nodes: WalkthroughNode[] = [
      makeNode({ id: "stable-id-1", label: "A" }),
    ]

    const result = generateMermaidFlowchart(nodes, [])

    expect(result).toContain("stable-id-1")
  })

  it("generates no duplicate node IDs", () => {
    const nodes: WalkthroughNode[] = [
      makeNode({ id: "n1", label: "A" }),
      makeNode({ id: "n2", label: "B" }),
      makeNode({ id: "n3", label: "C" }),
    ]

    const result = generateMermaidFlowchart(nodes, [])

    // Count occurrences of each ID in node definitions (not edges)
    const lines = result.split("\n")
    const nodeLines = lines.filter((l) => l.includes("["))
    const ids = nodeLines.map((l) => l.trim().split("[")[0])
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("handles empty nodes array gracefully", () => {
    const result = generateMermaidFlowchart([], [])
    expect(result).toBe("flowchart LR")
  })

  it("handles edges without matching nodes", () => {
    const edges: WalkthroughEdge[] = [makeEdge({ from: "x", to: "y" })]
    const result = generateMermaidFlowchart([], edges)
    expect(result).toContain("x -->|calls| y")
  })
})

// ---- generateAsciiGraph ---------------------------------------------------

describe("generateAsciiGraph", () => {
  it("generates a layered ASCII view with tags", () => {
    const nodes: WalkthroughNode[] = [
      makeNode({ id: "fe1", label: "LoginForm.onSubmit", tags: ["frontend"] }),
      makeNode({ id: "api1", label: "POST /api/login", tags: ["api"] }),
      makeNode({ id: "s1", label: "AuthService.login", tags: ["service"] }),
    ]
    const edges: WalkthroughEdge[] = [
      makeEdge({ from: "fe1", to: "api1" }),
      makeEdge({ from: "api1", to: "s1" }),
    ]

    const result = generateAsciiGraph(nodes, edges)

    expect(result).toContain("[Frontend]")
    expect(result).toContain("[Api]")
    expect(result).toContain("[Service]")
    expect(result).toContain("LoginForm.onSubmit")
    expect(result).toContain("POST /api/login")
    expect(result).toContain("AuthService.login")
    expect(result).toContain("|")
    expect(result).toContain("v")
  })

  it("maintains stable output for same input", () => {
    const nodes: WalkthroughNode[] = [
      makeNode({ id: "a", label: "A", tags: ["x"] }),
      makeNode({ id: "b", label: "B", tags: ["y"] }),
    ]
    const edges: WalkthroughEdge[] = [makeEdge({ from: "a", to: "b" })]

    const result1 = generateAsciiGraph(nodes, edges)
    const result2 = generateAsciiGraph(nodes, edges)

    expect(result1).toBe(result2)
  })

  it("handles nodes without tags", () => {
    const nodes: WalkthroughNode[] = [
      makeNode({ id: "n1", label: "Func A" }),
      makeNode({ id: "n2", label: "Func B" }),
    ]
    const edges: WalkthroughEdge[] = [makeEdge()]

    const result = generateAsciiGraph(nodes, edges)

    expect(result).toContain("[Ungrouped]")
    expect(result).toContain("Func A")
    expect(result).toContain("Func B")
  })

  it("handles empty input", () => {
    const result = generateAsciiGraph([], [])
    expect(result).toBe("")
  })
})
