// ---------------------------------------------------------------------------
// E2E integration test: Real OpenCode server + SDK generation path
//
// This test is opt-in because it requires:
// - `opencode` installed and functional
// - network/model access (may incur cost)
//
// Enable by setting:
//   CRUMBPATH_E2E_OPENCODE=1
// Optional:
//   CRUMBPATH_E2E_MODEL=opencode/gpt-5-nano
// ---------------------------------------------------------------------------

import * as assert from "node:assert"
import { execFileSync } from "node:child_process"
import * as vscode from "vscode"

function getExtension(): vscode.Extension<unknown> | undefined {
  return vscode.extensions.getExtension("crumbpath.crumbpath")
}

async function getStore() {
  const ext = getExtension()
  if (!ext) return undefined
  const api = (await ext.activate()) as unknown as { getWalkthroughStore?: () => unknown } | undefined
  return api?.getWalkthroughStore?.()
}

suite("Walkthrough Generation — E2E (real opencode)", () => {
  test("crumbpath.generate succeeds via SDK and saves draft", async function () {
    this.timeout(10 * 60 * 1000)

    if (process.env.CRUMBPATH_E2E_OPENCODE !== "1") {
      console.log("CRUMBPATH_E2E_OPENCODE not set — skipping")
      return
    }

    // Ensure opencode is on PATH
    try {
      execFileSync("opencode", ["--version"], { stdio: "ignore" })
    } catch {
      console.log("opencode not available — skipping")
      return
    }

    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const model = process.env.CRUMBPATH_E2E_MODEL || "opencode/gpt-5-nano"

    const name = "e2e-generate"
    const prompt = "Walk me through the greeter module"

    const root = folders[0].uri
    const crumbpathDir = vscode.Uri.joinPath(root, ".crumbpath")
    const jsonUri = vscode.Uri.joinPath(crumbpathDir, `${name}.json`)
    const mdUri = vscode.Uri.joinPath(crumbpathDir, `${name}.md`)

    // Run generation non-interactively (SDK-first).
    await vscode.commands.executeCommand("crumbpath.generate", {
      userPrompt: prompt,
      walkthroughName: name,
      saveTarget: "draft",
      modelOverride: model,
    })

    // Verify draft saved
    const store = (await getStore()) as
      | undefined
      | { getDraft: (name: string) => Promise<{ name: string; source: string; walkthrough: { version: string } } | undefined>; deleteDraft: (name: string) => Promise<boolean> }

    assert.ok(store, "WalkthroughStore should be available after activation")

    const draft = await store.getDraft(name)

    if (!draft) {
      // If the draft wasn't saved, capture whatever OpenCode produced on disk.
      try {
        const raw = await vscode.workspace.fs.readFile(jsonUri)
        const text = new TextDecoder("utf-8").decode(raw)
        assert.fail(`Expected draft '${name}' to exist; found JSON file instead:\n${text.slice(0, 2000)}`)
      } catch {
        assert.fail(`Expected draft '${name}' to exist; no draft and no .crumbpath/${name}.json file found`)
      }
    }

    assert.strictEqual(draft!.source, "draft")
    assert.strictEqual(draft!.walkthrough.version, "1")

    // Cleanup to keep workspace stable
    await store.deleteDraft(name)
    try { await vscode.workspace.fs.delete(jsonUri) } catch {}
    try { await vscode.workspace.fs.delete(mdUri) } catch {}
  })
})
