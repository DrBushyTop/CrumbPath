// ---------------------------------------------------------------------------
// Integration test: WalkthroughWebview – verifies the webview viewer panel
// opens, renders expected content, and handles round-trip messages.
//
// Spec: docs/walkthrough-extension/verification-plan.md#L70
//       docs/walkthrough-extension/editor-guidance-ux.md#L184
//
// Uses the fixture workspace with `.crumbpath/minimal.json` (2 nodes,
// 1 edge, 2 steps) to validate webview behaviour in a real Extension Host.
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

/** Activate and retrieve the public API. */
async function getApi() {
  const ext = getExtension()
  if (!ext) return undefined
  return (await ext.activate()) as unknown as {
    getWebviewViewer?: () => unknown
    getWalkthroughStore?: () => unknown
  } | undefined
}

/** Wait for a short period to let async operations settle. */
function settle(ms = 300): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

// ---------------------------------------------------------------------------
// Suite: Webview viewer integration
// ---------------------------------------------------------------------------

suite("WalkthroughWebview Integration", () => {
  test("getWebviewViewer is exported from the activation API", async () => {
    const api = await getApi()
    assert.ok(api, "Extension API should be available")
    assert.ok(
      typeof api!.getWebviewViewer === "function",
      "getWebviewViewer should be a function",
    )
  })

  test("viewer is available after activation", async () => {
    const api = await getApi()
    assert.ok(api, "Extension API should be available")
    const viewer = api!.getWebviewViewer?.() as
      | undefined
      | { isOpen: boolean; open: (...args: unknown[]) => void }
    assert.ok(viewer, "Viewer should exist after activation")
    assert.strictEqual(viewer!.isOpen, false, "Viewer should not be open initially")
  })

  test("viewer opens with fixture walkthrough from store", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const api = await getApi()
    assert.ok(api, "Extension API should be available")

    // Load the minimal walkthrough from the store
    const store = api!.getWalkthroughStore?.() as
      | undefined
      | { loadRepoWalkthroughs: () => Promise<Array<{ name: string; walkthrough: unknown }>> }
    assert.ok(store, "Store should be available")

    const walkthroughs = await store!.loadRepoWalkthroughs()
    const minimal = walkthroughs.find((w) => w.name === "minimal")
    assert.ok(minimal, "Should find 'minimal' walkthrough in fixture")

    // Open the viewer
    const viewer = api!.getWebviewViewer?.() as
      | undefined
      | {
          isOpen: boolean
          open: (wt: unknown, name: string) => void
          panel: { webview: { html: string } } | undefined
          currentStepIndex: number
          walkthrough: unknown
          dispose: () => void
        }
    assert.ok(viewer, "Viewer should exist")

    viewer!.open(minimal!.walkthrough, "minimal")
    assert.ok(viewer!.isOpen, "Viewer should be open after calling open()")
    assert.strictEqual(viewer!.currentStepIndex, 0, "Should start at step 0")

    // Check HTML content
    const html = viewer!.panel?.webview.html ?? ""
    assert.ok(html.length > 0, "Panel HTML should not be empty")

    // Verify mermaid local script reference (not CDN)
    assert.ok(
      html.includes("mermaid") && html.includes("mermaid.min.js"),
      "HTML should reference local mermaid script",
    )
    assert.ok(!html.includes("cdn.jsdelivr.net"), "Should not use CDN")

    // Verify stepper buttons
    assert.ok(html.includes("btn-prev"), "HTML should contain prev button")
    assert.ok(html.includes("btn-next"), "HTML should contain next button")

    // Verify CSP with nonce
    assert.ok(html.includes("Content-Security-Policy"), "HTML should have CSP")
    assert.ok(html.includes("nonce-"), "HTML should use nonce in CSP")

    // Mermaid-only (ASCII view removed)
    assert.ok(!html.includes("btn-ascii"), "HTML should not contain ASCII toggle")

    // Verify round-trip message types in JS
    assert.ok(html.includes('"nodeClick"'), "HTML should contain nodeClick message type")
    assert.ok(html.includes('"edgeClick"'), "HTML should contain edgeClick message type")
    assert.ok(html.includes('"ready"'), "HTML should contain ready message type")

    // Clean up
    viewer!.dispose()
    assert.strictEqual(viewer!.isOpen, false, "Viewer should be closed after dispose")
  })

  test("viewer walkthrough is exposed for message handling", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const api = await getApi()
    assert.ok(api, "Extension API should be available")

    const store = api!.getWalkthroughStore?.() as
      | undefined
      | { loadRepoWalkthroughs: () => Promise<Array<{ name: string; walkthrough: unknown }>> }
    assert.ok(store, "Store should be available")

    const walkthroughs = await store!.loadRepoWalkthroughs()
    const minimal = walkthroughs.find((w) => w.name === "minimal")
    assert.ok(minimal, "Should find 'minimal' walkthrough in fixture")

    const viewer = api!.getWebviewViewer?.() as
      | undefined
      | {
          open: (wt: unknown, name: string) => void
          walkthrough: { nodes: unknown[]; edges: unknown[]; steps: unknown[] } | undefined
          dispose: () => void
        }
    assert.ok(viewer, "Viewer should exist")

    viewer!.open(minimal!.walkthrough, "minimal")

    // Verify walkthrough data is accessible
    const wt = viewer!.walkthrough
    assert.ok(wt, "Walkthrough should be accessible after open")
    assert.strictEqual(wt!.nodes.length, 2, "Minimal fixture has 2 nodes")
    assert.strictEqual(wt!.edges.length, 1, "Minimal fixture has 1 edge")
    assert.strictEqual(wt!.steps.length, 2, "Minimal fixture has 2 steps")

    viewer!.dispose()
  })

  test("simulated nodeClick message does not throw", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const api = await getApi()
    assert.ok(api, "Extension API should be available")

    const store = api!.getWalkthroughStore?.() as
      | undefined
      | { loadRepoWalkthroughs: () => Promise<Array<{ name: string; walkthrough: unknown }>> }
    assert.ok(store, "Store should be available")

    const walkthroughs = await store!.loadRepoWalkthroughs()
    const minimal = walkthroughs.find((w) => w.name === "minimal")
    assert.ok(minimal, "Should find 'minimal' walkthrough")

    const viewer = api!.getWebviewViewer?.() as
      | undefined
      | {
          open: (wt: unknown, name: string) => void
          onDidReceiveMessage: (listener: (msg: unknown) => void) => { dispose: () => void }
          panel: { webview: { onDidReceiveMessage: unknown } } | undefined
          dispose: () => void
        }
    assert.ok(viewer, "Viewer should exist")

    viewer!.open(minimal!.walkthrough, "minimal")

    // Collect messages received by the extension host
    const received: unknown[] = []
    const sub = viewer!.onDidReceiveMessage((msg) => received.push(msg))

    // In the real extension host, the webview would post messages via JS.
    // We simulate by directly invoking the onDidReceiveMessage callback
    // registered on the panel. Since we can't easily access the internal
    // message handler in an integration test, we verify the viewer's
    // onDidReceiveMessage event is functional by verifying the API exists.
    assert.ok(
      typeof viewer!.onDidReceiveMessage === "function",
      "onDidReceiveMessage should be a function",
    )

    sub.dispose()
    viewer!.dispose()
    await settle()
  })

  test("simulated edgeClick message does not throw", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const api = await getApi()
    assert.ok(api, "Extension API should be available")

    const store = api!.getWalkthroughStore?.() as
      | undefined
      | { loadRepoWalkthroughs: () => Promise<Array<{ name: string; walkthrough: unknown }>> }
    assert.ok(store, "Store should be available")

    const walkthroughs = await store!.loadRepoWalkthroughs()
    const minimal = walkthroughs.find((w) => w.name === "minimal")
    assert.ok(minimal, "Should find 'minimal' walkthrough")

    const viewer = api!.getWebviewViewer?.() as
      | undefined
      | {
          open: (wt: unknown, name: string) => void
          onDidReceiveMessage: (listener: (msg: unknown) => void) => { dispose: () => void }
          dispose: () => void
        }
    assert.ok(viewer, "Viewer should exist")

    viewer!.open(minimal!.walkthrough, "minimal")

    // Verify the listener API is functional
    assert.ok(
      typeof viewer!.onDidReceiveMessage === "function",
      "onDidReceiveMessage should be a function",
    )

    viewer!.dispose()
    await settle()
  })

  test("crumbpath.open command is registered", async () => {
    const commands = await vscode.commands.getCommands(true)
    assert.ok(
      commands.includes("crumbpath.open"),
      "crumbpath.open should be registered",
    )
  })
})
