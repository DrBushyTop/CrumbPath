// ---------------------------------------------------------------------------
// Unit tests for WalkthroughTreeProvider (task 3)
// Spec: docs/walkthrough-extension/verification-plan.md#L63
//
// Validates that the TreeDataProvider returns the expected three-level
// hierarchy: walkthrough → step → node.
// ---------------------------------------------------------------------------

import { describe, it, expect, beforeEach } from "vitest"
import {
  workspace,
  _resetMockState,
  _setFsReadDirectoryHandler,
  _setFsReadFileHandler,
  FileType,
} from "vscode"
import { WalkthroughStore } from "../../walkthrough/store.js"
import {
  WalkthroughTreeProvider,
  WalkthroughTreeItem,
  CONTEXT_WALKTHROUGH,
  CONTEXT_STEP,
  CONTEXT_NODE,
} from "../../walkthrough/treeView.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Minimal valid walkthrough matching the fixture structure. */
function fixtureWalkthrough(): Record<string, unknown> {
  return {
    version: "1",
    createdAt: "2025-01-15T10:00:00Z",
    createdBy: { tool: "opencode", model: "claude-sonnet-4-20250514" },
    prompt: "Walk me through the greeter module",
    nodes: [
      {
        id: "n1",
        kind: "function",
        label: "greet",
        file: "src/greeter.ts",
        range: { start: { line: 4, character: 0 }, end: { line: 10, character: 1 } },
        symbol: { name: "greet", kind: "function" },
        language: "typescript",
        tags: ["core"],
        fingerprint: { textHash: "a1b2c3d4", createdAt: "2025-01-15T10:00:00Z" },
      },
      {
        id: "n2",
        kind: "function",
        label: "formatName",
        file: "src/greeter.ts",
        range: { start: { line: 12, character: 0 }, end: { line: 16, character: 1 } },
        symbol: { name: "formatName", kind: "function" },
        language: "typescript",
        tags: ["util"],
      },
    ],
    edges: [
      {
        from: "n1",
        to: "n2",
        type: "calls",
        evidence: {
          callsite: {
            file: "src/greeter.ts",
            range: { start: { line: 7, character: 15 }, end: { line: 7, character: 35 } },
            textSnippet: "formatName(name)",
          },
        },
      },
    ],
    steps: [
      {
        id: "s1",
        title: "The greet function",
        nodeIds: ["n1"],
        narrationMd: "The `greet` function is the public entry point.",
      },
      {
        id: "s2",
        title: "Name formatting",
        nodeIds: ["n1", "n2"],
        narrationMd: "`greet` calls `formatName` to normalise the input.",
      },
    ],
  }
}

/** Encode an object as UTF-8 Uint8Array. */
function toBytes(obj: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(obj))
}

/** Create a minimal mock ExtensionContext. */
function createMockContext() {
  const data = new Map<string, unknown>()
  return {
    subscriptions: [] as Array<{ dispose: () => void }>,
    workspaceState: {
      get<T>(key: string, defaultValue?: T): T | undefined {
        if (data.has(key)) return data.get(key) as T
        return defaultValue
      },
      async update(key: string, value: unknown): Promise<void> {
        if (value === undefined) data.delete(key)
        else data.set(key, value)
      },
    },
    globalState: {
      get: () => undefined,
      update: async () => {},
    },
    extensionPath: "/mock/extension",
    extensionUri: { fsPath: "/mock/extension" },
    storagePath: "/mock/storage",
    globalStoragePath: "/mock/globalStorage",
  } as unknown as import("vscode").ExtensionContext
}

/** Set up mock FS to serve a walkthrough. */
function setupMockFs(walkthroughName: string, data: Record<string, unknown>) {
  workspace.workspaceFolders = [
    { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
  ] as unknown as typeof workspace.workspaceFolders

  _setFsReadDirectoryHandler(async () => [
    [`${walkthroughName}.json`, FileType.File],
  ] as [string, number][])

  _setFsReadFileHandler(async () => toBytes(data))
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  _resetMockState()
})

// ---------------------------------------------------------------------------
// Suite: tree hierarchy
// ---------------------------------------------------------------------------

describe("WalkthroughTreeProvider – hierarchy", () => {
  it("returns walkthrough roots from getChildren(undefined)", async () => {
    setupMockFs("minimal", fixtureWalkthrough())
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    const roots = await provider.getChildren(undefined)
    expect(roots).toHaveLength(1)
    expect(roots[0]).toBeInstanceOf(WalkthroughTreeItem)
    expect(roots[0].label).toBe("minimal")
    expect(roots[0].contextValue).toBe(CONTEXT_WALKTHROUGH)

    provider.dispose()
    store.dispose()
  })

  it("returns step children for a walkthrough root", async () => {
    setupMockFs("minimal", fixtureWalkthrough())
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    const roots = await provider.getChildren(undefined)
    expect(roots).toHaveLength(1)

    const steps = await provider.getChildren(roots[0])
    expect(steps).toHaveLength(2)
    expect(steps[0].label).toBe("The greet function")
    expect(steps[0].contextValue).toBe(CONTEXT_STEP)
    expect(steps[1].label).toBe("Name formatting")
    expect(steps[1].contextValue).toBe(CONTEXT_STEP)

    provider.dispose()
    store.dispose()
  })

  it("returns node children for a step", async () => {
    setupMockFs("minimal", fixtureWalkthrough())
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    const roots = await provider.getChildren(undefined)
    const steps = await provider.getChildren(roots[0])

    // Step s1 has nodeIds: ["n1"]
    const nodesS1 = await provider.getChildren(steps[0])
    expect(nodesS1).toHaveLength(1)
    expect(nodesS1[0].label).toBe("greet")
    expect(nodesS1[0].contextValue).toBe(CONTEXT_NODE)

    // Step s2 has nodeIds: ["n1", "n2"]
    const nodesS2 = await provider.getChildren(steps[1])
    expect(nodesS2).toHaveLength(2)
    expect(nodesS2[0].label).toBe("greet")
    expect(nodesS2[1].label).toBe("formatName")

    provider.dispose()
    store.dispose()
  })

  it("node items have no children (leaf)", async () => {
    setupMockFs("minimal", fixtureWalkthrough())
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    const roots = await provider.getChildren(undefined)
    const steps = await provider.getChildren(roots[0])
    const nodes = await provider.getChildren(steps[0])

    const leafChildren = await provider.getChildren(nodes[0])
    expect(leafChildren).toHaveLength(0)

    provider.dispose()
    store.dispose()
  })
})

// ---------------------------------------------------------------------------
// Suite: node items carry revealNode command
// ---------------------------------------------------------------------------

describe("WalkthroughTreeProvider – node command", () => {
  it("node items have a crumbpath.revealNode command", async () => {
    setupMockFs("minimal", fixtureWalkthrough())
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    const roots = await provider.getChildren(undefined)
    const steps = await provider.getChildren(roots[0])
    const nodes = await provider.getChildren(steps[0])

    const nodeItem = nodes[0]
    expect(nodeItem.command).toBeDefined()
    expect(nodeItem.command!.command).toBe("crumbpath.revealNode")
    expect(nodeItem.command!.arguments).toHaveLength(1)

    const payload = nodeItem.command!.arguments![0]
    expect(payload.walkthroughName).toBe("minimal")
    expect(payload.nodeId).toBe("n1")
    expect(payload.node.label).toBe("greet")

    provider.dispose()
    store.dispose()
  })
})

// ---------------------------------------------------------------------------
// Suite: getTreeItem returns the item unchanged
// ---------------------------------------------------------------------------

describe("WalkthroughTreeProvider – getTreeItem", () => {
  it("returns the same item passed in", async () => {
    setupMockFs("minimal", fixtureWalkthrough())
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    const roots = await provider.getChildren(undefined)
    const treeItem = provider.getTreeItem(roots[0])
    expect(treeItem).toBe(roots[0])

    provider.dispose()
    store.dispose()
  })
})

// ---------------------------------------------------------------------------
// Suite: refresh
// ---------------------------------------------------------------------------

describe("WalkthroughTreeProvider – refresh", () => {
  it("fires onDidChangeTreeData when refresh() is called", async () => {
    setupMockFs("minimal", fixtureWalkthrough())
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    let fired = false
    provider.onDidChangeTreeData(() => {
      fired = true
    })

    await provider.refresh()
    expect(fired).toBe(true)

    provider.dispose()
    store.dispose()
  })

  it("returns empty roots when no walkthroughs exist", async () => {
    workspace.workspaceFolders = undefined
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    await provider.refresh()
    const roots = await provider.getChildren(undefined)
    expect(roots).toHaveLength(0)

    provider.dispose()
    store.dispose()
  })
})

// ---------------------------------------------------------------------------
// Suite: icons and descriptions
// ---------------------------------------------------------------------------

describe("WalkthroughTreeProvider – item metadata", () => {
  it("walkthrough root has book icon", async () => {
    setupMockFs("minimal", fixtureWalkthrough())
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    const roots = await provider.getChildren(undefined)
    const icon = roots[0].iconPath as { id: string }
    expect(icon.id).toBe("book")

    provider.dispose()
    store.dispose()
  })

  it("step items show node count in description", async () => {
    setupMockFs("minimal", fixtureWalkthrough())
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    const roots = await provider.getChildren(undefined)
    const steps = await provider.getChildren(roots[0])

    expect(steps[0].description).toBe("1 node(s)")
    expect(steps[1].description).toBe("2 node(s)")

    provider.dispose()
    store.dispose()
  })

  it("node items show file path in description", async () => {
    setupMockFs("minimal", fixtureWalkthrough())
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    const roots = await provider.getChildren(undefined)
    const steps = await provider.getChildren(roots[0])
    const nodes = await provider.getChildren(steps[0])

    expect(nodes[0].description).toBe("src/greeter.ts")

    provider.dispose()
    store.dispose()
  })

  it("function nodes get symbol-function icon", async () => {
    setupMockFs("minimal", fixtureWalkthrough())
    const store = new WalkthroughStore()
    store.init(createMockContext())
    const provider = new WalkthroughTreeProvider(store)

    const roots = await provider.getChildren(undefined)
    const steps = await provider.getChildren(roots[0])
    const nodes = await provider.getChildren(steps[0])

    const icon = nodes[0].iconPath as { id: string }
    expect(icon.id).toBe("symbol-function")

    provider.dispose()
    store.dispose()
  })
})
