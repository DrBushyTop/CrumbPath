// ---------------------------------------------------------------------------
// generate.ts — Walkthrough generation pipeline
//
// Orchestrates the full flow:
//   1. Prompt user for description and name
//   2. Ask save target (Repo or Draft)
//   3. Run OpenCode via `opencode run` with the walkthrough agent
//   4. Parse output, save result, refresh tree, and open viewer
//
// Spec: docs/walkthrough-extension/extension-architecture.md#L45
//       docs/walkthrough-extension/opencode-integration.md
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import { OpenCodeBridge } from "./bridge.js"
import { WalkthroughStore } from "../walkthrough/store.js"
import { parseWalkthroughJson } from "../walkthrough/parseWalkthrough.js"
import { computeNodeDrift, type DriftReport } from "../walkthrough/drift.js"
import { computeReanalysisSignal, type ReanalysisSignal } from "../walkthrough/reanalysis.js"
import { detectFallbackMode, type FallbackDetection } from "../walkthrough/fallback.js"
import { WalkthroughWebview } from "../webview/index.js"
import { GuidanceController } from "../guidance/index.js"
import { WalkthroughTreeProvider } from "../walkthrough/treeView.js"
import { logInfo, logWarn, logError } from "../log.js"

/** Save target chosen by the user. */
export type SaveTarget = "repo" | "draft"

/**
 * Slugify a prompt into a filesystem-safe name.
 * E.g. "explain how the ordering process works" -> "explain-how-the-ordering-process-works"
 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60)
}

/**
 * Build the CLI args array for `opencode run`.
 *
 * @param prompt - The full prompt (user prompt + guided UX instructions).
 * @param modelOverride - Optional model override string.
 * @param serverRunning - Whether the OpenCode server is running.
 * @param port - The server port (used with --attach when server is running).
 */
export function buildRunArgs(
  prompt: string,
  modelOverride: string | undefined,
  serverRunning: boolean,
  port: number,
): string[] {
  const args = ["run", "--agent", "walkthrough", "--prompt", prompt]

  if (modelOverride) {
    args.push("--model", modelOverride)
  }

  if (serverRunning) {
    args.push("--attach", `http://127.0.0.1:${port}`)
  }

  return args
}

/**
 * Wait for a JSON file to appear at the given URI, polling every 500ms.
 * Returns the parsed JSON content or undefined if timed out.
 */
async function waitForJsonFile(
  fileUri: vscode.Uri,
  timeoutMs: number = 10_000,
): Promise<unknown | undefined> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const raw = await vscode.workspace.fs.readFile(fileUri)
      const text = new TextDecoder("utf-8").decode(raw)
      return JSON.parse(text)
    } catch {
      // File not yet available
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  return undefined
}

/** Context object passed to the generate pipeline. */
export interface GenerateContext {
  bridge: OpenCodeBridge
  store: WalkthroughStore
  webviewViewer: WalkthroughWebview
  guidanceController?: GuidanceController
  treeProvider?: WalkthroughTreeProvider
}

/**
 * Run the full walkthrough generation pipeline.
 *
 * This is the implementation behind the `crumbpath.generate` command.
 */
export async function runGenerate(ctx: GenerateContext): Promise<void> {
  const { bridge, store, webviewViewer, guidanceController, treeProvider } = ctx

  // 1. Check availability
  const available = await bridge.checkAvailable()
  if (!available) {
    return // caller handles unavailable messaging
  }

  // 2. Get workspace root
  const folders = vscode.workspace.workspaceFolders
  if (!folders || folders.length === 0) {
    vscode.window.showWarningMessage(
      "CrumbPath: Open a workspace folder before generating a walkthrough.",
    )
    return
  }
  const workspaceRoot = folders[0].uri

  // 3. Ask user for a natural-language prompt
  const userPrompt = await vscode.window.showInputBox({
    title: "Generate Walkthrough",
    prompt: "Describe what you want the walkthrough to explain",
    placeHolder: "e.g. explain how the ordering process works",
    ignoreFocusOut: true,
  })
  if (!userPrompt) return // cancelled

  // 4. Ask for a walkthrough name (default: slug from prompt)
  const defaultName = slugify(userPrompt)
  const walkthroughName = await vscode.window.showInputBox({
    title: "Walkthrough Name",
    prompt: "Short identifier for this walkthrough",
    value: defaultName,
    placeHolder: defaultName,
    ignoreFocusOut: true,
    validateInput: (v) => {
      if (!v.trim()) return "Name cannot be empty"
      if (/[/\\]/.test(v)) return "Name cannot contain path separators"
      return undefined
    },
  })
  if (!walkthroughName) return // cancelled

  // 5. Ask save target: Repo or Draft
  const targetPick = await vscode.window.showQuickPick(
    [
      {
        label: "$(folder) Save to Repository",
        description: `.crumbpath/${walkthroughName}.json`,
        target: "repo" as SaveTarget,
      },
      {
        label: "$(note) Save as Draft",
        description: "Local workspace draft (not committed)",
        target: "draft" as SaveTarget,
      },
    ],
    {
      title: "Save Target",
      placeHolder: "Where should the walkthrough be saved?",
    },
  )
  if (!targetPick) return // cancelled
  const saveTarget = targetPick.target

  // 6. Read model override
  const modelOverride = vscode.workspace
    .getConfiguration("crumbpath")
    .get<string>("model", "")
  if (modelOverride) {
    logInfo(`crumbpath.generate: model override — "${modelOverride}"`)
  }

  // 7. Build full prompt
  const fullPrompt = bridge.buildWalkthroughPrompt(userPrompt)
  logInfo(`crumbpath.generate: prompt built (${fullPrompt.length} chars)`)

  // 8. Create output channel for streaming
  const output = vscode.window.createOutputChannel("CrumbPath OpenCode", { log: true })
  output.show(true)
  output.appendLine(`[CrumbPath] Generating walkthrough: "${walkthroughName}"`)
  output.appendLine(`[CrumbPath] Prompt: ${userPrompt}`)
  output.appendLine(`[CrumbPath] Save target: ${saveTarget}`)
  if (modelOverride) {
    output.appendLine(`[CrumbPath] Model override: ${modelOverride}`)
  }
  output.appendLine("")

  // 9. Run with progress UX
  const result = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `CrumbPath: Generating "${walkthroughName}"...`,
      cancellable: true,
    },
    async (progress, token) => {
      progress.report({ message: "Starting OpenCode..." })

      // Ensure server is started lazily
      const serverRunning = await bridge.ensureServer()
      const status = bridge.getStatus()
      logInfo(
        `crumbpath.generate: server=${serverRunning}, mode=${status.mode}`,
      )

      progress.report({ message: "Running walkthrough agent..." })

      // Build CLI args
      const args = buildRunArgs(
        fullPrompt,
        modelOverride || undefined,
        status.serverRunning,
        bridge.port,
      )

      logInfo(`crumbpath.generate: opencode ${args.join(" ")}`)

      try {
        const cliResult = await bridge.runCli(
          workspaceRoot.fsPath,
          args,
          {
            cancellation: token,
            onStdout: (data) => output.appendLine(data.trimEnd()),
            onStderr: (data) => output.appendLine(`[stderr] ${data.trimEnd()}`),
          },
        )

        if (token.isCancellationRequested) {
          output.appendLine("\n[CrumbPath] Generation cancelled by user.")
          logInfo("crumbpath.generate: cancelled by user")
          return undefined
        }

        return cliResult
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        logError(`crumbpath.generate: CLI error — ${msg}`)
        output.appendLine(`\n[CrumbPath] Error: ${msg}`)
        return undefined
      }
    },
  )

  if (!result) return // cancelled or error

  if (result.exitCode !== 0) {
    logWarn(`crumbpath.generate: opencode exited with code ${result.exitCode}`)
    output.appendLine(`\n[CrumbPath] opencode exited with code ${result.exitCode}`)
    vscode.window.showErrorMessage(
      `CrumbPath: Walkthrough generation failed (exit code ${result.exitCode}). ` +
        "Check the 'CrumbPath OpenCode' output channel for details.",
    )
    return
  }

  // 10. Wait for the JSON output file
  output.appendLine("\n[CrumbPath] Waiting for output file...")
  const crumbpathDir = vscode.Uri.joinPath(workspaceRoot, ".crumbpath")
  const jsonUri = vscode.Uri.joinPath(crumbpathDir, `${walkthroughName}.json`)

  const rawJson = await waitForJsonFile(jsonUri)
  if (!rawJson) {
    logWarn("crumbpath.generate: output JSON file not found after timeout")
    vscode.window.showErrorMessage(
      `CrumbPath: Expected output at .crumbpath/${walkthroughName}.json but file was not found. ` +
        "Check the 'CrumbPath OpenCode' output channel.",
    )
    return
  }

  // 11. Parse and validate
  let walkthrough
  try {
    walkthrough = parseWalkthroughJson(rawJson, `${walkthroughName}.json`)
    logInfo(`crumbpath.generate: walkthrough validated — ${walkthrough.nodes.length} nodes, ${walkthrough.steps.length} steps`)
    output.appendLine(
      `[CrumbPath] Walkthrough validated: ${walkthrough.nodes.length} nodes, ${walkthrough.steps.length} steps`,
    )
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    logError(`crumbpath.generate: validation error — ${msg}`)
    output.appendLine(`\n[CrumbPath] Validation error: ${msg}`)
    vscode.window.showErrorMessage(
      "CrumbPath: Generated walkthrough failed validation. " +
        "Check the 'CrumbPath OpenCode' output channel.",
    )
    return
  }

  // 12. Save to target
  if (saveTarget === "draft") {
    // Save as draft, then clean up repo files
    try {
      await store.saveDraft(walkthroughName, rawJson)
      logInfo(`crumbpath.generate: saved draft "${walkthroughName}"`)
      output.appendLine(`[CrumbPath] Saved as draft: "${walkthroughName}"`)

      // Delete the temp repo files generated by OpenCode
      try {
        await vscode.workspace.fs.delete(jsonUri)
        logInfo(`crumbpath.generate: cleaned up temp file ${jsonUri.fsPath}`)
      } catch {
        // Best-effort cleanup; file may not exist or may have been cleaned already
      }

      // Also try to clean up the .md file if OpenCode generated one
      const mdUri = vscode.Uri.joinPath(crumbpathDir, `${walkthroughName}.md`)
      try {
        await vscode.workspace.fs.delete(mdUri)
      } catch {
        // Best-effort cleanup
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logError(`crumbpath.generate: draft save error — ${msg}`)
      vscode.window.showErrorMessage(`CrumbPath: Failed to save draft — ${msg}`)
      return
    }
  } else {
    // Repo: files are already in .crumbpath/ — just log
    logInfo(`crumbpath.generate: saved to repo .crumbpath/${walkthroughName}.json`)
    output.appendLine(`[CrumbPath] Saved to repo: .crumbpath/${walkthroughName}.json`)
  }

  // 13. Refresh tree view
  await treeProvider?.refresh()

  // 14. Compute drift and open in viewer (same as crumbpath.open but without QuickPick)
  let drift: DriftReport | undefined
  let reanalysis: ReanalysisSignal | undefined
  let fallback: FallbackDetection | undefined

  fallback = detectFallbackMode(walkthrough)

  if (folders.length > 0) {
    drift = computeNodeDrift(walkthrough, workspaceRoot.fsPath)
    reanalysis = computeReanalysisSignal({
      nodeStatuses: drift,
      edges: walkthrough.edges,
      nodes: walkthrough.nodes,
    })
  }

  webviewViewer.open(walkthrough, walkthroughName, drift, reanalysis, fallback)

  guidanceController?.setWalkthrough(walkthroughName, walkthrough, drift)

  output.appendLine("\n[CrumbPath] Walkthrough generation complete!")
  vscode.window.showInformationMessage(
    `CrumbPath: Walkthrough "${walkthroughName}" generated successfully!`,
  )
}
