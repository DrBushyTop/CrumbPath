// ---------------------------------------------------------------------------
// Integration test: Guided UX – walkthrough JSON with targets/focus/summaryMd
// loads correctly and navigation prefers `targets` over stale `file/range`.
//
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L43
//       implementation_plan.md § 8 verification
//
// Uses the sample-workspace fixture which includes both minimal.json and
// guided.json walkthrough artifacts.
// ---------------------------------------------------------------------------

import * as assert from "node:assert"
import * as path from "node:path"
import * as vscode from "vscode"

import { navigateToNode } from "../../navigator/navigator.js"
import {
  computeStepFocusTargets,
  computeAllFocusTargets,
} from "../../navigator/targets.js"
import type { WalkthroughNode, Walkthrough } from "../../walkthrough/types.js"

// ---- Helpers --------------------------------------------------------------

/** Path to the sample-workspace fixture root. */
function sampleWorkspaceRoot(): vscode.Uri {
  const projectRoot = path.resolve(__dirname, "..", "..", "..", "..")
  return vscode.Uri.file(
    path.join(projectRoot, "src", "test", "fixtures", "sample-workspace"),
  )
}

/** Wait for VS Code to settle after editor operations. */
function settle(ms = 200): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Ensure the CrumbPath extension is activated and return the store. */
async function getStoreFromExtension() {
  const ext = vscode.extensions.getExtension("crumbpath.crumbpath")
  if (!ext) return undefined
  const api = (await ext.activate()) as unknown as {
    getWalkthroughStore?: () => {
      loadRepoWalkthroughs: () => Promise<
        Array<{ name: string; source: string; walkthrough: Walkthrough }>
      >
    }
  } | undefined
  return api?.getWalkthroughStore?.()
}

// ---- Tests ----------------------------------------------------------------

suite("Guided UX Integration", () => {
  setup(async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors")
    await settle(100)
  })

  // -- Store loading -------------------------------------------------------

  test("guided.json loads via WalkthroughStore with targets, focus, and summaryMd", async () => {
    const store = await getStoreFromExtension()
    if (!store) {
      console.log("Store not available — skipping")
      return
    }

    const results = await store.loadRepoWalkthroughs()
    const guided = results.find((r) => r.name === "guided")
    assert.ok(guided, "Should discover walkthrough named 'guided'")
    assert.strictEqual(guided!.source, "repo")

    const wt = guided!.walkthrough

    // Verify guided-UX fields on nodes
    const g1 = wt.nodes.find((n) => n.id === "g1")
    assert.ok(g1, "Node g1 should exist")
    assert.ok(g1!.targets, "Node g1 should have targets")
    assert.ok(g1!.targets!.length >= 2, "Node g1 should have at least 2 targets")
    assert.strictEqual(g1!.targets![0].type, "definition")
    assert.strictEqual(g1!.targets![1].type, "callsite")
    assert.ok(g1!.summaryMd, "Node g1 should have summaryMd")

    const g2 = wt.nodes.find((n) => n.id === "g2")
    assert.ok(g2, "Node g2 should exist")
    assert.ok(g2!.summaryMd, "Node g2 should have summaryMd")
    assert.ok(g2!.targets, "Node g2 should have targets")

    // Verify guided-UX fields on edges
    const edge = wt.edges.find((e) => e.id === "e1")
    assert.ok(edge, "Edge e1 should exist with stable id")
    assert.strictEqual(edge!.from, "g1")
    assert.strictEqual(edge!.to, "g2")

    // Verify guided-UX fields on steps
    const s1 = wt.steps.find((s) => s.id === "gs1")
    assert.ok(s1, "Step gs1 should exist")
    assert.ok(s1!.focus, "Step gs1 should have focus")
    assert.strictEqual(s1!.focus!.primaryNodeId, "g1")
    assert.strictEqual(s1!.focus!.mode, "definition")

    const s2 = wt.steps.find((s) => s.id === "gs2")
    assert.ok(s2, "Step gs2 should exist")
    assert.ok(s2!.focus, "Step gs2 should have focus")
    assert.ok(s2!.substeps, "Step gs2 should have substeps")
    assert.strictEqual(s2!.substeps!.length, 2, "Step gs2 should have 2 substeps")
  })

  // -- Navigation prefers targets ------------------------------------------

  test("navigation prefers targets over stale node.range", async () => {
    const store = await getStoreFromExtension()
    if (!store) {
      console.log("Store not available — skipping")
      return
    }

    const results = await store.loadRepoWalkthroughs()
    const guided = results.find((r) => r.name === "guided")
    assert.ok(guided, "guided walkthrough must be loaded")

    // Node g1 has range at line 999 (stale/out-of-bounds) but targets
    // pointing to line 5. Navigation should use targets.
    const g1 = guided!.walkthrough.nodes.find((n) => n.id === "g1")!

    const result = await navigateToNode(g1, sampleWorkspaceRoot())

    assert.strictEqual(result.status, "ok", "Navigation should succeed")
    if (result.status === "ok") {
      assert.strictEqual(
        result.method,
        "target",
        "Navigation should use 'target' method (from targets array), not range or fallback",
      )
    }

    await settle()

    // Verify the editor selection matches the definition target range
    const editor = vscode.window.activeTextEditor
    assert.ok(editor, "An editor should be active")
    assert.ok(
      editor!.document.uri.fsPath.endsWith("greeter.ts"),
      `Active file should be greeter.ts, got: ${editor!.document.uri.fsPath}`,
    )

    // The definition target range is line 5-9 (0-based)
    const sel = editor!.selection
    assert.strictEqual(
      sel.start.line,
      5,
      `Selection start line should be 5 (from targets[0].range), got ${sel.start.line}`,
    )
    assert.strictEqual(
      sel.end.line,
      9,
      `Selection end line should be 9 (from targets[0].range), got ${sel.end.line}`,
    )
  })

  // -- Step focus targets --------------------------------------------------

  test("computeStepFocusTargets respects focus and substeps", async () => {
    const store = await getStoreFromExtension()
    if (!store) {
      console.log("Store not available — skipping")
      return
    }

    const results = await store.loadRepoWalkthroughs()
    const guided = results.find((r) => r.name === "guided")
    assert.ok(guided, "guided walkthrough must be loaded")

    const wt = guided!.walkthrough

    // Step gs2 has focus + substeps
    const s2 = wt.steps.find((s) => s.id === "gs2")!
    const targets = computeStepFocusTargets(s2, wt.nodes)

    assert.ok(targets.length >= 2, `Expected at least 2 focus targets, got ${targets.length}`)

    // First target should be from focus.primaryNodeId (g1) with callsite preference
    assert.strictEqual(targets[0].nodeId, "g1", "First target should be g1 (focus.primaryNodeId)")
    assert.strictEqual(
      targets[0].targetType,
      "callsite",
      "First target should be callsite (from focus.mode)",
    )

    // Second target from substep: g2 with definition preference
    assert.strictEqual(targets[1].nodeId, "g2", "Second target should be g2 (from substep)")
    assert.strictEqual(
      targets[1].targetType,
      "definition",
      "Second target should be definition (from substep.preferTargetType)",
    )
  })

  // -- All focus targets ---------------------------------------------------

  test("computeAllFocusTargets produces deterministic order across steps", async () => {
    const store = await getStoreFromExtension()
    if (!store) {
      console.log("Store not available — skipping")
      return
    }

    const results = await store.loadRepoWalkthroughs()
    const guided = results.find((r) => r.name === "guided")
    assert.ok(guided, "guided walkthrough must be loaded")

    const wt = guided!.walkthrough
    const allTargets = computeAllFocusTargets(wt.steps, wt.nodes)

    // Step gs1 should produce 1 target (g1 definition), step gs2 should produce 2
    assert.ok(
      allTargets.length >= 3,
      `Expected at least 3 total focus targets, got ${allTargets.length}`,
    )

    // Verify step indices are monotonically non-decreasing
    for (let i = 1; i < allTargets.length; i++) {
      assert.ok(
        allTargets[i].stepIndex >= allTargets[i - 1].stepIndex,
        "Step indices should be monotonically non-decreasing",
      )
    }

    // First target should come from step index 0
    assert.strictEqual(allTargets[0].stepIndex, 0, "First target should be from step 0")
  })

  // -- Next/Prev does not throw -------------------------------------------

  test("crumbpath.next and crumbpath.prev do not throw", async () => {
    // These commands should execute without error even when no walkthrough
    // is explicitly opened in the webview — they log a warning and return.

    await assert.doesNotReject(
      async () => vscode.commands.executeCommand("crumbpath.next"),
      "crumbpath.next should not throw",
    )

    await assert.doesNotReject(
      async () => vscode.commands.executeCommand("crumbpath.prev"),
      "crumbpath.prev should not throw",
    )
  })

  // -- Editor Guidance: Hover on focus range --------------------------------
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L156

  test("hover provider returns hover with step title on focus range", async () => {
    const ext = vscode.extensions.getExtension("crumbpath.crumbpath")
    if (!ext) {
      console.log("Extension not found — skipping")
      return
    }
    const api = (await ext.activate()) as unknown as {
      getGuidanceController?: () => {
        setWalkthrough: (id: string, wt: Walkthrough, drift?: unknown) => void
        state: { focusTarget?: { file: string; range: { start: { line: number; character: number }; end: { line: number; character: number } } } }
      }
      getWalkthroughStore?: () => {
        loadRepoWalkthroughs: () => Promise<
          Array<{ name: string; source: string; walkthrough: Walkthrough }>
        >
      }
    }

    const store = api?.getWalkthroughStore?.()
    const controller = api?.getGuidanceController?.()
    if (!store || !controller) {
      console.log("Store or guidance controller not available — skipping")
      return
    }

    // Load the guided walkthrough and set it on the controller
    const results = await store.loadRepoWalkthroughs()
    const guided = results.find((r) => r.name === "guided")
    assert.ok(guided, "guided walkthrough must be loaded")

    controller.setWalkthrough("guided", guided!.walkthrough)
    await settle(300)

    // The focus target from step 0 should be g1 definition at line 5-9 of greeter.ts
    const focusTarget = controller.state.focusTarget
    assert.ok(focusTarget, "Focus target should be set after setWalkthrough")

    // Open the file containing the focus target
    const greeterUri = vscode.Uri.joinPath(
      sampleWorkspaceRoot(),
      focusTarget!.file,
    )
    const doc = await vscode.workspace.openTextDocument(greeterUri)
    await vscode.window.showTextDocument(doc)
    await settle(300)

    // Execute the hover provider at a position within the focus range
    const hoverPosition = new vscode.Position(
      focusTarget!.range.start.line,
      focusTarget!.range.start.character,
    )
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      "vscode.executeHoverProvider",
      doc.uri,
      hoverPosition,
    )

    // Look for a CrumbPath hover that mentions the step title
    const stepTitle = guided!.walkthrough.steps[0].title
    const crumbpathHover = hovers?.find((h) =>
      h.contents.some((c) => {
        const text = typeof c === "string" ? c : (c as vscode.MarkdownString).value
        return text.includes(stepTitle)
      }),
    )

    assert.ok(
      crumbpathHover,
      `Expected a hover containing step title "${stepTitle}" at the focus range. ` +
        `Got ${hovers?.length ?? 0} hover(s): ${hovers?.map((h) => h.contents.map((c) => typeof c === "string" ? c.slice(0, 60) : (c as vscode.MarkdownString).value.slice(0, 60)).join("; ")).join(" | ") ?? "none"}`,
    )
  })

  // -- Editor Guidance: CodeLens on focus node ------------------------------
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L169

  test("CodeLens provider returns walkthrough lenses on focus node", async () => {
    const ext = vscode.extensions.getExtension("crumbpath.crumbpath")
    if (!ext) {
      console.log("Extension not found — skipping")
      return
    }
    const api = (await ext.activate()) as unknown as {
      getGuidanceController?: () => {
        setWalkthrough: (id: string, wt: Walkthrough, drift?: unknown) => void
        state: { focusTarget?: { file: string; range: { start: { line: number; character: number }; end: { line: number; character: number } } } }
      }
      getWalkthroughStore?: () => {
        loadRepoWalkthroughs: () => Promise<
          Array<{ name: string; source: string; walkthrough: Walkthrough }>
        >
      }
    }

    const store = api?.getWalkthroughStore?.()
    const controller = api?.getGuidanceController?.()
    if (!store || !controller) {
      console.log("Store or guidance controller not available — skipping")
      return
    }

    const results = await store.loadRepoWalkthroughs()
    const guided = results.find((r) => r.name === "guided")
    assert.ok(guided, "guided walkthrough must be loaded")

    controller.setWalkthrough("guided", guided!.walkthrough)
    await settle(300)

    const focusTarget = controller.state.focusTarget
    assert.ok(focusTarget, "Focus target should be set")

    // Open the file containing the focus target
    const greeterUri = vscode.Uri.joinPath(
      sampleWorkspaceRoot(),
      focusTarget!.file,
    )
    const doc = await vscode.workspace.openTextDocument(greeterUri)
    await vscode.window.showTextDocument(doc)
    await settle(300)

    // Execute the CodeLens provider
    const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>(
      "vscode.executeCodeLensProvider",
      doc.uri,
    )

    // Look for our walkthrough lenses (should have Step X/Y, Next, Prev, Open Viewer)
    const walkthroughLenses = lenses?.filter((l) =>
      l.command?.title?.includes("Walkthrough") ||
      l.command?.title?.includes("Next") ||
      l.command?.title?.includes("Prev") ||
      l.command?.title?.includes("Open Viewer"),
    )

    assert.ok(
      walkthroughLenses && walkthroughLenses.length >= 3,
      `Expected at least 3 walkthrough CodeLens (Step, Next, Prev), ` +
        `got ${walkthroughLenses?.length ?? 0}. ` +
        `Total lenses: ${lenses?.length ?? 0}. ` +
        `Lens titles: ${lenses?.map((l) => l.command?.title ?? "(unresolved)").join(", ") ?? "none"}`,
    )

    // Verify the Step indicator lens mentions the step count
    const stepLens = walkthroughLenses?.find((l) =>
      l.command?.title?.includes("Step 1/2"),
    )
    assert.ok(
      stepLens,
      `Expected a CodeLens with "Step 1/2" in its title`,
    )
  })

  // -- Editor Guidance: Peek Step Notes command ----------------------------
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L165

  test("crumbpath.peekStepNotes opens a document with step narration", async () => {
    const ext = vscode.extensions.getExtension("crumbpath.crumbpath")
    if (!ext) {
      console.log("Extension not found — skipping")
      return
    }
    const api = (await ext.activate()) as unknown as {
      getGuidanceController?: () => {
        setWalkthrough: (id: string, wt: Walkthrough, drift?: unknown) => void
      }
      getWalkthroughStore?: () => {
        loadRepoWalkthroughs: () => Promise<
          Array<{ name: string; source: string; walkthrough: Walkthrough }>
        >
      }
    }

    const store = api?.getWalkthroughStore?.()
    const controller = api?.getGuidanceController?.()
    if (!store || !controller) {
      console.log("Store or guidance controller not available — skipping")
      return
    }

    const results = await store.loadRepoWalkthroughs()
    const guided = results.find((r) => r.name === "guided")
    assert.ok(guided, "guided walkthrough must be loaded")

    controller.setWalkthrough("guided", guided!.walkthrough)
    await settle(200)

    // Execute the peek command
    await vscode.commands.executeCommand("crumbpath.peekStepNotes")
    await settle(500)

    // The peek notes command opens a virtual document with the step narration
    const editor = vscode.window.activeTextEditor
    assert.ok(editor, "An editor should be active after peekStepNotes")

    const docText = editor!.document.getText()
    const expectedNarration = guided!.walkthrough.steps[0].narrationMd
    const expectedTitle = guided!.walkthrough.steps[0].title

    assert.ok(
      docText.includes(expectedTitle),
      `Peek document should contain step title "${expectedTitle}". ` +
        `Got document text (first 200 chars): ${docText.slice(0, 200)}`,
    )

    assert.ok(
      docText.includes(expectedNarration),
      `Peek document should contain step narration. ` +
        `Expected substring: "${expectedNarration.slice(0, 80)}..."`,
    )

    // Verify the scheme is our custom scheme
    assert.strictEqual(
      editor!.document.uri.scheme,
      "crumbpath-peek",
      `Peek document should use the "crumbpath-peek" URI scheme, ` +
        `got "${editor!.document.uri.scheme}"`,
    )
  })
})
