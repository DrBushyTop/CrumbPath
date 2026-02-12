// ---------------------------------------------------------------------------
// WalkthroughStore integration tests (task 2.3)
// Spec: docs/walkthrough-extension/verification-plan.md#L59
// ---------------------------------------------------------------------------

import * as assert from "node:assert"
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

suite("WalkthroughStore Integration", () => {
  test("discovers .crumbpath/*.json from fixture workspace", async () => {
    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) {
      console.log("No workspace folder open — skipping")
      return
    }

    const store = (await getStore()) as
      | undefined
      | {
          loadRepoWalkthroughs: () =>
            Promise<Array<{ name: string; source: string; walkthrough: { version: string; prompt: string } }>>
        }
    assert.ok(store, "WalkthroughStore should be available after activation")

    const results = await store!.loadRepoWalkthroughs()
    assert.ok(results.length >= 1, `Expected at least 1 walkthrough, got ${results.length}`)

    const minimal = results.find((r) => r.name === "minimal")
    assert.ok(minimal, "Should discover walkthrough named 'minimal'")
    assert.strictEqual(minimal!.source, "repo")
    assert.strictEqual(minimal!.walkthrough.version, "1")
    assert.strictEqual(minimal!.walkthrough.prompt, "Walk me through the greeter module")
  })

  test("loadAll returns repo walkthroughs (drafts empty by default)", async () => {
    const store = (await getStore()) as
      | undefined
      | { loadAll: () => Promise<Array<{ source: string }>> }
    assert.ok(store, "WalkthroughStore should be available after activation")

    const all = await store!.loadAll()
    assert.ok(all.length >= 1, `Expected at least 1 walkthrough, got ${all.length}`)
    assert.ok(all.some((e) => e.source === "repo"), "Expected at least one repo walkthrough")
  })
})
