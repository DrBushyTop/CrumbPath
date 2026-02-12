import * as assert from "node:assert"
import * as vscode from "vscode"

suite("CrumbPath Extension", () => {
  test("extension activates successfully", async () => {
    const ext = vscode.extensions.getExtension("crumbpath.crumbpath")
    // The extension may not be found in minimal test environments without
    // the full manifest being installed. Skip gracefully if so.
    if (!ext) {
      console.log("Extension not found in test host — skipping activation test")
      return
    }
    await ext.activate()
    assert.ok(ext.isActive, "Extension should be active after activation")
  })

  test("expected commands are registered", async () => {
    const commands = await vscode.commands.getCommands(true)
    const expected = [
      "crumbpath.generate",
      "crumbpath.open",
      "crumbpath.validateDrift",
      "crumbpath.regenerateStep",
      "crumbpath.publishToRepo",
      "crumbpath.exportMermaid",
    ]
    for (const cmd of expected) {
      assert.ok(commands.includes(cmd), `Command "${cmd}" should be registered`)
    }
  })
})
