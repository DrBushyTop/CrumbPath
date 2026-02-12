// ---------------------------------------------------------------------------
// Integration test: WalkthroughTreeView – verifies the TreeDataProvider
// returns expected items for the fixture workspace.
//
// Spec: docs/walkthrough-extension/verification-plan.md#L63
//
// Uses the fixture workspace with `.crumbpath/minimal.json` (2 nodes,
// 2 steps) to validate the three-level tree hierarchy.
// ---------------------------------------------------------------------------

import * as assert from "node:assert"
import * as vscode from "vscode"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Get the CrumbPath extension, or skip gracefully if not installed. */
function getExtension(): vscode.Extension<unknown> | undefined {
  return vscode.extensions.getExtension("crumbpath.crumbpath")
}

/** Activate and retrieve the tree provider from the extension API. */
async function getTreeProvider() {
  const ext = getExtension()
  if (!ext) return undefined
  const api = (await ext.activate()) as unknown as {
    getTreeProvider?: () => unknown
  } | undefined
  return api?.getTreeProvider?.() as
    | undefined
    | {
        refresh: () => Promise<void>
        getChildren: (element?: unknown) => Promise<unknown[]>
        getTreeItem: (element: unknown) => unknown
      }
}

/** Wait for a short period to let async operations settle. */
function settle(ms = 300): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

// ---------------------------------------------------------------------------
// Suite: TreeView integration
// ---------------------------------------------------------------------------

suite("WalkthroughTreeView Integration", () => {
  test("tree provider is available after activation", async () => {
    const provider = await getTreeProvider()
    assert.ok(provider, "TreeProvider should be available after activation")
  })

  test("root items contain the 'minimal' walkthrough from fixture", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const provider = await getTreeProvider()
    assert.ok(provider, "TreeProvider should be available")

    // Force a refresh to ensure fixture data is loaded
    await provider!.refresh()
    await settle()

    const roots = await provider!.getChildren(undefined)
    assert.ok(roots.length >= 1, `Expected at least 1 root, got ${roots.length}`)

    // Check the minimal walkthrough is present
    const rootItems = roots as Array<{ label: string; contextValue: string }>
    const minimal = rootItems.find((r) => r.label === "minimal")
    assert.ok(minimal, "Should find 'minimal' walkthrough in roots")
    assert.strictEqual(
      minimal!.contextValue,
      "crumbpath.walkthrough",
      "Root item should have walkthrough context value",
    )
  })

  test("walkthrough root has step children matching fixture", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const provider = await getTreeProvider()
    assert.ok(provider, "TreeProvider should be available")

    await provider!.refresh()
    await settle()

    const roots = await provider!.getChildren(undefined)
    const rootItems = roots as Array<{ label: string }>
    const minimal = rootItems.find((r) => r.label === "minimal")
    assert.ok(minimal, "Should find 'minimal' walkthrough")

    const steps = (await provider!.getChildren(minimal)) as Array<{
      label: string
      contextValue: string
      description: string | undefined
    }>
    assert.strictEqual(steps.length, 2, "minimal walkthrough should have 2 steps")

    assert.strictEqual(steps[0].label, "The greet function")
    assert.strictEqual(steps[0].contextValue, "crumbpath.step")

    assert.strictEqual(steps[1].label, "Name formatting")
    assert.strictEqual(steps[1].contextValue, "crumbpath.step")
  })

  test("step children are the expected nodes", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const provider = await getTreeProvider()
    assert.ok(provider, "TreeProvider should be available")

    await provider!.refresh()
    await settle()

    const roots = await provider!.getChildren(undefined)
    const rootItems = roots as Array<{ label: string }>
    const minimal = rootItems.find((r) => r.label === "minimal")
    assert.ok(minimal, "Should find 'minimal' walkthrough")

    const steps = (await provider!.getChildren(minimal)) as Array<{
      label: string
    }>

    // Step s1: "The greet function" → nodeIds: ["n1"]
    const nodesS1 = (await provider!.getChildren(steps[0])) as Array<{
      label: string
      contextValue: string
      description: string | undefined
      command: vscode.Command | undefined
    }>
    assert.strictEqual(nodesS1.length, 1, "Step s1 should have 1 node")
    assert.strictEqual(nodesS1[0].label, "greet")
    assert.strictEqual(nodesS1[0].contextValue, "crumbpath.node")
    assert.strictEqual(nodesS1[0].description, "src/greeter.ts")

    // Step s2: "Name formatting" → nodeIds: ["n1", "n2"]
    const nodesS2 = (await provider!.getChildren(steps[1])) as Array<{
      label: string
      contextValue: string
    }>
    assert.strictEqual(nodesS2.length, 2, "Step s2 should have 2 nodes")
    assert.strictEqual(nodesS2[0].label, "greet")
    assert.strictEqual(nodesS2[1].label, "formatName")
  })

  test("node items carry crumbpath.revealNode command", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const provider = await getTreeProvider()
    assert.ok(provider, "TreeProvider should be available")

    await provider!.refresh()
    await settle()

    const roots = await provider!.getChildren(undefined)
    const rootItems = roots as Array<{ label: string }>
    const minimal = rootItems.find((r) => r.label === "minimal")
    assert.ok(minimal, "Should find 'minimal' walkthrough")

    const steps = (await provider!.getChildren(minimal)) as Array<{
      label: string
    }>
    const nodes = (await provider!.getChildren(steps[0])) as Array<{
      command: vscode.Command | undefined
    }>
    assert.ok(nodes.length >= 1, "Should have at least 1 node")

    const cmd = nodes[0].command
    assert.ok(cmd, "Node item should have a command")
    assert.strictEqual(cmd!.command, "crumbpath.revealNode")
    assert.ok(cmd!.arguments, "Command should have arguments")
    assert.strictEqual(cmd!.arguments!.length, 1)

    const payload = cmd!.arguments![0] as {
      walkthroughName: string
      nodeId: string
      node: { label: string }
    }
    assert.strictEqual(payload.walkthroughName, "minimal")
    assert.strictEqual(payload.nodeId, "n1")
    assert.strictEqual(payload.node.label, "greet")
  })

  test("node items are leaf (no children)", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const provider = await getTreeProvider()
    assert.ok(provider, "TreeProvider should be available")

    await provider!.refresh()
    await settle()

    const roots = await provider!.getChildren(undefined)
    const rootItems = roots as Array<{ label: string }>
    const minimal = rootItems.find((r) => r.label === "minimal")
    assert.ok(minimal, "Should find 'minimal' walkthrough")

    const steps = (await provider!.getChildren(minimal)) as Array<unknown>
    const nodes = (await provider!.getChildren(steps[0])) as Array<unknown>
    assert.ok(nodes.length >= 1)

    const leafChildren = await provider!.getChildren(nodes[0])
    assert.strictEqual(leafChildren.length, 0, "Node items should have no children")
  })

  test("crumbpath.revealNode command is registered", async () => {
    const commands = await vscode.commands.getCommands(true)
    assert.ok(
      commands.includes("crumbpath.revealNode"),
      "crumbpath.revealNode should be registered",
    )
  })

  test("crumbpath.refreshWalkthroughs command is registered", async () => {
    const commands = await vscode.commands.getCommands(true)
    assert.ok(
      commands.includes("crumbpath.refreshWalkthroughs"),
      "crumbpath.refreshWalkthroughs should be registered",
    )
  })
})
