// ---------------------------------------------------------------------------
// E2E quality tests: generate walkthroughs against THIS repo and persist the
// produced artifacts for human review.
//
// Opt-in because it requires:
// - `opencode` installed and functional
// - network/model access (may incur cost)
//
// Enable by setting:
//   CRUMBPATH_E2E_OPENCODE=1
// Optional:
//   CRUMBPATH_E2E_MODEL=azure-openai-sponsored/gpt-5.1-region
// ---------------------------------------------------------------------------

import * as assert from "node:assert"
import { execFileSync } from "node:child_process"
import * as vscode from "vscode"

function getExtension(): vscode.Extension<unknown> | undefined {
  return vscode.extensions.getExtension("crumbpath.crumbpath")
}

async function ensureWorkspaceRoot(): Promise<vscode.Uri | undefined> {
  const folders = vscode.workspace.workspaceFolders
  if (!folders || folders.length === 0) return undefined
  return folders[0].uri
}

async function ensureDir(uri: vscode.Uri): Promise<void> {
  try {
    const stat = await vscode.workspace.fs.stat(uri)
    if (stat.type & vscode.FileType.Directory) return
  } catch {
    // ignore
  }
  await vscode.workspace.fs.createDirectory(uri)
}

async function readUtf8(uri: vscode.Uri): Promise<string> {
  const raw = await vscode.workspace.fs.readFile(uri)
  return new TextDecoder("utf-8").decode(raw)
}

async function writeUtf8(uri: vscode.Uri, text: string): Promise<void> {
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(text))
}

async function copyArtifacts(opts: {
  root: vscode.Uri
  name: string
  jsonUri: vscode.Uri
  mdUri: vscode.Uri
}): Promise<{ jsonText: string; mdText: string; outJson: vscode.Uri; outMd: vscode.Uri }> {
  const { root, name, jsonUri, mdUri } = opts

  const jsonText = await readUtf8(jsonUri)
  const mdText = await readUtf8(mdUri)

  const outDir = vscode.Uri.joinPath(root, "e2e-artifacts", "walkthroughs")
  await ensureDir(outDir)

  const outJson = vscode.Uri.joinPath(outDir, `${name}.json`)
  const outMd = vscode.Uri.joinPath(outDir, `${name}.md`)

  await writeUtf8(outJson, jsonText)
  await writeUtf8(outMd, mdText)

  return { jsonText, mdText, outJson, outMd }
}

async function assertSomeKeyFilesReferenced(jsonText: string, expected: string[]): Promise<void> {
  for (const path of expected) {
    assert.ok(
      jsonText.includes(`"file": "${path}"`) || jsonText.includes(`"file":"${path}"`),
      `Expected generated JSON to reference '${path}'`,
    )
  }
}

async function assertAllNodeFilesExist(root: vscode.Uri, jsonText: string): Promise<void> {
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch (err) {
    assert.fail(`Generated JSON is not valid JSON: ${String(err)}`)
  }

  const nodes = (parsed as { nodes?: unknown }).nodes
  assert.ok(Array.isArray(nodes), "Expected 'nodes' to be an array")

  for (const n of nodes as Array<{ file?: unknown }>) {
    if (!n || typeof n !== "object") continue
    const file = (n as { file?: unknown }).file
    if (typeof file !== "string" || !file.trim()) continue
    try {
      const stat = await vscode.workspace.fs.stat(vscode.Uri.joinPath(root, file))
      assert.ok(stat.type & vscode.FileType.File, `Expected node file to exist: ${file}`)
    } catch {
      assert.fail(`Generated node references missing file: ${file}`)
    }
  }
}

async function runGenerateAndPersist(opts: {
  name: string
  prompt: string
  model: string
  expectedKeyFiles: string[]
}): Promise<{ outJson: vscode.Uri; outMd: vscode.Uri }> {
  const { name, prompt, model, expectedKeyFiles } = opts

  const ext = getExtension()
  if (!ext) {
    console.log("Extension not found in test host — skipping")
    return { outJson: vscode.Uri.parse("file:///dev/null"), outMd: vscode.Uri.parse("file:///dev/null") }
  }
  await ext.activate()

  const root = await ensureWorkspaceRoot()
  if (!root) {
    console.log("No workspace folder open — skipping")
    return { outJson: vscode.Uri.parse("file:///dev/null"), outMd: vscode.Uri.parse("file:///dev/null") }
  }

  const crumbpathDir = vscode.Uri.joinPath(root, ".crumbpath")
  const jsonUri = vscode.Uri.joinPath(crumbpathDir, `${name}.json`)
  const mdUri = vscode.Uri.joinPath(crumbpathDir, `${name}.md`)

  await vscode.commands.executeCommand("crumbpath.generate", {
    userPrompt: prompt,
    walkthroughName: name,
    saveTarget: "repo",
    modelOverride: model,
  })

  const { jsonText, mdText, outJson, outMd } = await copyArtifacts({
    root,
    name,
    jsonUri,
    mdUri,
  })

  // Basic quality assertions (avoid overfitting to model variance)
  assert.ok(jsonText.includes('"version"'), "Expected JSON to contain version")
  assert.ok(mdText.trim().length > 0, "Expected MD artifact to be non-empty")
  await assertAllNodeFilesExist(root, jsonText)
  await assertSomeKeyFilesReferenced(jsonText, expectedKeyFiles)

  // Keep artifacts for review; clean up the .crumbpath outputs to avoid polluting the repo.
  try { await vscode.workspace.fs.delete(jsonUri) } catch {}
  try { await vscode.workspace.fs.delete(mdUri) } catch {}

  return { outJson, outMd }
}

suite("Walkthrough Generation — E2E Quality (real opencode, repo workspace)", () => {
  test("generate: extension walkthrough generation pipeline", async function () {
    this.timeout(15 * 60 * 1000)

    if (process.env.CRUMBPATH_E2E_OPENCODE !== "1") {
      console.log("CRUMBPATH_E2E_OPENCODE not set — skipping")
      return
    }

    try {
      execFileSync("opencode", ["--version"], { stdio: "ignore" })
    } catch {
      console.log("opencode not available — skipping")
      return
    }

    const model = process.env.CRUMBPATH_E2E_MODEL || "azure-openai-sponsored/gpt-5.1-region"

    await runGenerateAndPersist({
      name: "e2e-ext-generate",
      model,
      prompt:
        "Explain how the VS Code extension 'CrumbPath' generates walkthroughs using OpenCode. " +
        "Focus on the real code paths for the crumbpath.generate command (inputs, prompt building, SDK vs CLI execution, output files, and validation).",
      expectedKeyFiles: [
        "src/extension.ts",
        "src/opencode/generate.ts",
        "src/opencode/bridge.ts",
      ],
    })
  })

  test("generate: webview rendering + navigation plumbing", async function () {
    this.timeout(15 * 60 * 1000)

    if (process.env.CRUMBPATH_E2E_OPENCODE !== "1") {
      console.log("CRUMBPATH_E2E_OPENCODE not set — skipping")
      return
    }

    try {
      execFileSync("opencode", ["--version"], { stdio: "ignore" })
    } catch {
      console.log("opencode not available — skipping")
      return
    }

    const model = process.env.CRUMBPATH_E2E_MODEL || "azure-openai-sponsored/gpt-5.1-region"

    await runGenerateAndPersist({
      name: "e2e-ext-webview",
      model,
      prompt:
        "Explain how CrumbPath renders and drives the walkthrough viewer webview. " +
        "Include how Mermaid/ASCII graphs are generated, how step navigation works, and how node/edge click messages are handled by the extension host.",
      expectedKeyFiles: [
        "src/webview/walkthroughWebview.ts",
        "src/webview/mermaidGraph.ts",
        "src/extension.ts",
      ],
    })
  })

  test("generate: drift + heuristic fallback behavior", async function () {
    this.timeout(15 * 60 * 1000)

    if (process.env.CRUMBPATH_E2E_OPENCODE !== "1") {
      console.log("CRUMBPATH_E2E_OPENCODE not set — skipping")
      return
    }

    try {
      execFileSync("opencode", ["--version"], { stdio: "ignore" })
    } catch {
      console.log("opencode not available — skipping")
      return
    }

    const model = process.env.CRUMBPATH_E2E_MODEL || "azure-openai-sponsored/gpt-5.1-region"

    await runGenerateAndPersist({
      name: "e2e-ext-drift",
      model,
      prompt:
        "Explain how CrumbPath detects drift and heuristic fallback mode when opening a walkthrough. " +
        "Focus on what gets computed in the extension host (drift statuses, reanalysis signal, heuristic edge handling) and how those signals reach the webview.",
      expectedKeyFiles: [
        "src/walkthrough/drift.ts",
        "src/walkthrough/fallback.ts",
        "src/webview/walkthroughWebview.ts",
      ],
    })
  })
})
