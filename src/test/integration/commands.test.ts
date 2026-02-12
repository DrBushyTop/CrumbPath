// ---------------------------------------------------------------------------
// Layer 2: Extension Host integration tests — Commands
// Spec: docs/walkthrough-extension/verification-plan.md#L62
//
// Validates that:
//   - all expected commands are registered after activation
//   - crumbpath.open executes without throwing in the fixture workspace
//   - crumbpath.validateDrift executes without throwing and returns a result
//   - crumbpath.doctor command is also registered
// ---------------------------------------------------------------------------

import * as assert from "node:assert"
import * as vscode from "vscode"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Ensure the CrumbPath extension is activated. */
async function ensureActivated(): Promise<void> {
  const ext = vscode.extensions.getExtension("crumbpath.crumbpath")
  if (ext && !ext.isActive) {
    await ext.activate()
  }
}

// ---------------------------------------------------------------------------
// Suite: command registration
// ---------------------------------------------------------------------------

suite("CrumbPath Commands — registration", () => {
  suiteSetup(async () => {
    await ensureActivated()
  })

  test("all expected commands are registered", async () => {
    const commands = await vscode.commands.getCommands(true)
    const expected = [
      "crumbpath.generate",
      "crumbpath.open",
      "crumbpath.validateDrift",
      "crumbpath.regenerateStep",
      "crumbpath.publishToRepo",
      "crumbpath.exportMermaid",
      "crumbpath.doctor",
      "crumbpath.revealNode",
      "crumbpath.refreshWalkthroughs",
    ]
    for (const cmd of expected) {
      assert.ok(commands.includes(cmd), `Command "${cmd}" should be registered`)
    }
  })
})

// ---------------------------------------------------------------------------
// Suite: crumbpath.open
// ---------------------------------------------------------------------------

suite("CrumbPath Commands — crumbpath.open", () => {
  suiteSetup(async () => {
    await ensureActivated()
  })

  test("crumbpath.open does not throw when walkthroughs exist", async () => {
    // The fixture workspace has .crumbpath/minimal.json.
    // We can't interact with the QuickPick programmatically in the
    // extension host tests, but we can verify the command doesn't throw.
    // The QuickPick will time out (no user input) and the command returns
    // undefined — that's fine for this test.

    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder — skipping crumbpath.open test")
      return
    }

    // Execute the command — it should not throw. The QuickPick will show
    // but since we can't pick an item in test mode, we wrap in a timeout
    // race so the test completes.
    const openPromise = vscode.commands.executeCommand("crumbpath.open")

    // Dismiss any QuickPick after a brief delay by sending Escape
    const dismissTimer = setTimeout(() => {
      void vscode.commands.executeCommand("workbench.action.closeQuickOpen")
    }, 500)

    try {
      await Promise.race([
        openPromise,
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ])
    } finally {
      clearTimeout(dismissTimer)
    }

    // If we got here without throwing, the command executed successfully.
    assert.ok(true, "crumbpath.open completed without throwing")
  })
})

// ---------------------------------------------------------------------------
// Suite: crumbpath.validateDrift
// ---------------------------------------------------------------------------

suite("CrumbPath Commands — crumbpath.validateDrift", () => {
  suiteSetup(async () => {
    await ensureActivated()
  })

  test("crumbpath.validateDrift returns drift results for fixture workspace", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder — skipping validateDrift test")
      return
    }

    // Execute the command — it returns ValidateDriftResult[]
    const result = await vscode.commands.executeCommand<unknown[]>(
      "crumbpath.validateDrift",
    )

    // The command should return an array (even if the fixture walkthrough
    // is somewhat stale; we just want structure)
    assert.ok(Array.isArray(result), "validateDrift should return an array")
    assert.ok(result.length > 0, "validateDrift should find at least one walkthrough")

    // Check the first result has the expected shape
    const first = result[0] as Record<string, unknown>
    assert.ok(
      typeof first.walkthroughName === "string",
      "result should have a walkthroughName",
    )
    assert.ok(first.driftReport !== undefined, "result should have a driftReport")
    assert.ok(first.reanalysis !== undefined, "result should have a reanalysis signal")

    // The reanalysis signal should have the expected shape
    const reanalysis = first.reanalysis as Record<string, unknown>
    assert.ok(
      typeof reanalysis.reanalysisNeeded === "boolean",
      "reanalysis.reanalysisNeeded should be boolean",
    )
    assert.ok(
      Array.isArray(reanalysis.triggers),
      "reanalysis.triggers should be an array",
    )
  })
})
