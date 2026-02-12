// ---------------------------------------------------------------------------
// Integration test: Tooling-Missing Fallback (A2/B1/C1)
//
// Spec: docs/walkthrough-extension/verification-plan.md#L99
//       docs/walkthrough-extension/open-questions.md#L114
//
// Validates:
//   1. Heuristic walkthrough fixture loads and viewer shows heuristic banner.
//   2. Drift/reanalysis ignores heuristic edges (crumbpath.validateDrift).
//   3. Fallback detection is correctly computed.
// ---------------------------------------------------------------------------

import * as assert from "node:assert"
import * as vscode from "vscode"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getExtension(): vscode.Extension<unknown> | undefined {
  return vscode.extensions.getExtension("crumbpath.crumbpath")
}

async function getApi() {
  const ext = getExtension()
  if (!ext) return undefined
  return (await ext.activate()) as unknown as {
    getWebviewViewer?: () => unknown
    getWalkthroughStore?: () => unknown
  } | undefined
}

function settle(ms = 300): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

// ---------------------------------------------------------------------------
// Suite: Heuristic fallback integration
// ---------------------------------------------------------------------------

suite("Tooling-Missing Fallback (A2/B1/C1)", () => {
  test("heuristic fixture is discovered by the store", async () => {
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
    const heuristic = walkthroughs.find((w) => w.name === "heuristic")
    assert.ok(heuristic, "Should find 'heuristic' walkthrough in fixture workspace")
  })

  test("viewer HTML contains heuristic banner markup when opened with heuristic walkthrough", async () => {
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
    const heuristic = walkthroughs.find((w) => w.name === "heuristic")
    assert.ok(heuristic, "Should find 'heuristic' walkthrough")

    const viewer = api!.getWebviewViewer?.() as
      | undefined
      | {
          isOpen: boolean
          open: (...args: unknown[]) => void
          panel: { webview: { html: string } } | undefined
          dispose: () => void
        }
    assert.ok(viewer, "Viewer should exist")

    // Open with fallback detection
    // The viewer.open() accepts (walkthrough, name, drift?, reanalysis?, fallback?)
    // We use a dynamic import to get detectFallbackMode
    const { detectFallbackMode } = await import("../../walkthrough/fallback.js")
    const fallback = detectFallbackMode(
      heuristic!.walkthrough as import("../../walkthrough/types.js").Walkthrough,
    )

    // Fallback should be detected
    assert.strictEqual(fallback.fallbackMode, true, "fallbackMode should be true for heuristic fixture")
    assert.ok(
      fallback.reasons.includes("heuristic_edges"),
      "reasons should include heuristic_edges",
    )
    assert.ok(
      fallback.heuristicEdgeIds.length > 0,
      "Should have at least one heuristic edge ID",
    )

    // Open viewer with fallback detection (no drift/reanalysis needed for this check)
    viewer!.open(
      heuristic!.walkthrough,
      "heuristic",
      undefined, // drift
      undefined, // reanalysis
      fallback,
    )

    assert.ok(viewer!.isOpen, "Viewer should be open after calling open()")

    // Check HTML contains the heuristic banner markup
    const html = viewer!.panel?.webview.html ?? ""
    assert.ok(
      html.includes("heuristic-banner"),
      "HTML should contain heuristic-banner element",
    )
    assert.ok(
      html.includes("Heuristic analysis"),
      "HTML should contain 'Heuristic analysis' text",
    )
    assert.ok(
      html.includes("render-only"),
      "HTML should mention render-only for heuristic edges",
    )
    assert.ok(
      html.includes("excluded from drift scoring"),
      "HTML should mention exclusion from drift scoring",
    )

    viewer!.dispose()
    await settle()
  })

  test("crumbpath.validateDrift excludes heuristic edges from broken edge counts", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    // Execute the validateDrift command — it computes drift for all walkthroughs
    const result = await vscode.commands.executeCommand<unknown[]>(
      "crumbpath.validateDrift",
    )

    assert.ok(Array.isArray(result), "validateDrift should return an array")

    // Find the heuristic walkthrough result
    const heuristicResult = (result as Array<Record<string, unknown>>).find(
      (r) => r.walkthroughName === "heuristic",
    )
    assert.ok(heuristicResult, "Should find heuristic walkthrough in drift results")

    // Check reanalysis signal
    const reanalysis = heuristicResult!.reanalysis as Record<string, unknown>
    assert.ok(reanalysis !== undefined, "Should have reanalysis signal")

    const metrics = reanalysis.metrics as Record<string, unknown>
    assert.ok(metrics !== undefined, "Should have reanalysis metrics")

    // The heuristic fixture has 2 edges total: 1 callsite + 1 heuristic
    // nonHeuristicEdges should be 1 (the callsite edge)
    assert.strictEqual(
      metrics.nonHeuristicEdges,
      1,
      "nonHeuristicEdges should be 1 (only the callsite edge, heuristic excluded)",
    )

    // totalEdges includes all (including heuristic)
    assert.strictEqual(
      metrics.totalEdges,
      2,
      "totalEdges should be 2 (callsite + heuristic)",
    )

    // Check fallback detection
    const fallback = heuristicResult!.fallback as Record<string, unknown>
    assert.ok(fallback !== undefined, "Should have fallback detection")
    assert.strictEqual(
      fallback.fallbackMode,
      true,
      "fallbackMode should be true for heuristic walkthrough",
    )

    const reasons = fallback.reasons as string[]
    assert.ok(
      reasons.includes("heuristic_edges"),
      "reasons should include heuristic_edges",
    )
  })

  test("non-heuristic walkthrough has fallbackMode=false", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const result = await vscode.commands.executeCommand<unknown[]>(
      "crumbpath.validateDrift",
    )

    assert.ok(Array.isArray(result), "validateDrift should return an array")

    // Find the minimal (non-heuristic) walkthrough result
    const minimalResult = (result as Array<Record<string, unknown>>).find(
      (r) => r.walkthroughName === "minimal",
    )
    assert.ok(minimalResult, "Should find minimal walkthrough in drift results")

    const fallback = minimalResult!.fallback as Record<string, unknown>
    assert.ok(fallback !== undefined, "Should have fallback detection")
    assert.strictEqual(
      fallback.fallbackMode,
      false,
      "fallbackMode should be false for non-heuristic walkthrough",
    )
  })
})
