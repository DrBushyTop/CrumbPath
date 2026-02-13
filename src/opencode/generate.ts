// ---------------------------------------------------------------------------
// generate.ts — Walkthrough generation pipeline
//
// Orchestrates the full flow:
//   1. Prompt user for description (single step — no name/folder prompts)
//   2. AI-generate a title using OpenCode's configured "small model"
//      (the same lightweight model path used for session title generation)
//   3. Run OpenCode via `opencode run` with the walkthrough agent
//   4. Parse output, save to draft (cache), refresh tree, and open viewer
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

export interface GenerateInputs {
  userPrompt: string
  /**
   * Explicit walkthrough name. When omitted (the normal interactive flow),
   * a title is AI-generated using OpenCode's configured "small model"
   * (the same model path used for session title generation), then slugified
   * for filesystem safety. If AI generation fails, a deterministic fallback
   * name is used: `walkthrough-YYYYMMDD-HHMM`.
   */
  walkthroughName?: string
  /**
   * @deprecated Generation now always saves to draft (cache) first.
   * Use `crumbpath.saveToRepo` to persist a draft to the repository.
   * Kept for backwards compatibility with tests; ignored at runtime.
   */
  saveTarget?: SaveTarget
  /** Optional override for the model (provider/model). */
  modelOverride?: string
}

type PermissionAction = "allow" | "deny" | "ask"
type PermissionRule = { permission: string; pattern: string; action: PermissionAction }

const WALKTHROUGH_PERMISSION_RULESET: PermissionRule[] = [
  { permission: "edit", pattern: "*", action: "deny" },
  { permission: "edit", pattern: ".crumbpath/**", action: "allow" },
  { permission: "edit", pattern: "**/.crumbpath/**", action: "allow" },
  { permission: "bash", pattern: "*", action: "deny" },
  { permission: "external_directory", pattern: "*", action: "deny" },
  // Allow limited subagent orchestration (mirrors bundled OPENCODE_CONFIG_DIR).
  { permission: "task", pattern: "*", action: "deny" },
  { permission: "task", pattern: "explore", action: "allow" },
  { permission: "task", pattern: "general", action: "allow" },
]

type SdkClient = {
  session: {
    create: (params?: unknown, options?: unknown) => Promise<unknown>
    prompt: (params: unknown, options?: unknown) => Promise<unknown>
    abort: (params: unknown, options?: unknown) => Promise<unknown>
  }
}

function parseModelOverride(value: string):
  | { providerID: string; modelID: string }
  | undefined {
  const trimmed = value.trim()
  const idx = trimmed.indexOf("/")
  if (idx <= 0 || idx >= trimmed.length - 1) return undefined
  return { providerID: trimmed.slice(0, idx), modelID: trimmed.slice(idx + 1) }
}

function unwrapSdkData(result: unknown): unknown {
  if (!result || typeof result !== "object") {
    throw new Error("OpenCode SDK: unexpected response shape")
  }
  if ("error" in result && (result as { error?: unknown }).error) {
    throw new Error(`OpenCode SDK error: ${String((result as { error?: unknown }).error)}`)
  }
  if ("data" in result) {
    const data = (result as { data?: unknown }).data
    if (data === undefined) {
      throw new Error("OpenCode SDK: missing data in response")
    }
    return data
  }
  throw new Error("OpenCode SDK: response did not include data")
}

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
 * Generate a deterministic fallback name based on the current timestamp.
 * Used when AI title generation fails.
 * E.g. "walkthrough-20260213-1430"
 */
export function defaultTimestampName(now: Date = new Date()): string {
  const y = now.getFullYear()
  const mo = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  const h = String(now.getHours()).padStart(2, "0")
  const mi = String(now.getMinutes()).padStart(2, "0")
  return `walkthrough-${y}${mo}${d}-${h}${mi}`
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
  message: string,
  title: string,
  modelOverride: string | undefined,
  serverRunning: boolean,
  port: number,
): string[] {
  // `opencode run` expects the user request as the positional `message`.
  // The `--prompt` flag is for overriding the system prompt and does not
  // replace the message.
  const args = ["run", message, "--agent", "walkthrough", "--title", title]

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
  timeoutMs: number = 180_000,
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
  return runGenerateWithInputs(ctx)
}

/**
 * Internal entrypoint that supports non-interactive inputs (for tests).
 */
export async function runGenerateWithInputs(
  ctx: GenerateContext,
  inputs?: Partial<GenerateInputs>,
): Promise<void> {
  const { bridge, store, webviewViewer, guidanceController, treeProvider } = ctx
  const strict = inputs !== undefined

  // 1. Check availability
  const available = await bridge.checkAvailable()
  if (!available) {
    if (strict) throw new Error("OpenCode is not available")
    return
  }

  // 2. Get workspace root
  const folders = vscode.workspace.workspaceFolders
  if (!folders || folders.length === 0) {
    const msg = "CrumbPath: Open a workspace folder before generating a walkthrough."
    if (strict) throw new Error(msg)
    vscode.window.showWarningMessage(msg)
    return
  }
  const workspaceRoot = folders[0].uri

  // 3. Resolve inputs — single-step: only the user prompt is interactive.
  //    The walkthrough name is AI-generated using OpenCode's "small model"
  //    (see bridge.generateTitle), with a deterministic timestamp fallback.
  const userPrompt = inputs?.userPrompt
    ? inputs.userPrompt
    : await vscode.window.showInputBox({
        title: "Generate Walkthrough",
        prompt: "Describe what you want the walkthrough to explain",
        placeHolder: "e.g. explain how the ordering process works",
        ignoreFocusOut: true,
      })
  if (!userPrompt) return

  // AI-generate a title using the small model (same path as OpenCode's
  // session title generation). Falls back to slug of the prompt, then to a
  // deterministic timestamp name.
  let walkthroughName: string
  if (inputs?.walkthroughName) {
    walkthroughName = inputs.walkthroughName
  } else {
    // Ensure the server is available for title generation
    const serverUp = await bridge.ensureServer()
    let aiTitle: string | undefined
    if (serverUp) {
      logInfo("crumbpath.generate: generating title via small model...")
      aiTitle = await bridge.generateTitle(workspaceRoot.fsPath, userPrompt)
    }

    if (aiTitle) {
      walkthroughName = slugify(aiTitle)
      logInfo(`crumbpath.generate: AI title → "${aiTitle}" → slug "${walkthroughName}"`)
    } else {
      // Fallback: try slugifying the prompt; if that yields empty, use timestamp
      const slugged = slugify(userPrompt)
      walkthroughName = slugged || defaultTimestampName()
      logInfo(`crumbpath.generate: fallback name → "${walkthroughName}"`)
    }
  }

  // Generation always saves to draft (cache) first.
  // Users can later persist to repo via "Save in Repository" action.
  const saveTarget: SaveTarget = "draft"

  // 4. Read model override
  const modelOverride =
    inputs?.modelOverride ??
    vscode.workspace
      .getConfiguration("crumbpath")
      .get<string>("model", "")
  if (modelOverride) {
    logInfo(`crumbpath.generate: model override — "${modelOverride}"`)
  }

  // 5. Build full prompt (includes required output file names)
  const fullPrompt =
    bridge.buildWalkthroughPrompt(userPrompt) +
    `\n\n## Output Files (Required)\n` +
    `Write the walkthrough artifacts to these exact files (create directories if needed):\n` +
    `- .crumbpath/${walkthroughName}.json\n` +
    `- .crumbpath/${walkthroughName}.md\n\n` +
    `The JSON must validate against the CrumbPath walkthrough schema (version 1).\n` +
    `Do not write or modify any other files.\n`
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

  // Show in-progress item in the sidebar tree view
  treeProvider?.setGenerating(walkthroughName)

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

      // Primary mode: server + SDK. Fallback: CLI.
      if (serverRunning && status.mode === "server" && status.serverRunning) {
        output.appendLine("[CrumbPath] Using OpenCode server mode (SDK).")

        const abortController = new AbortController()
        const cancelDisposable = token.onCancellationRequested(() => {
          abortController.abort()
        })

        let sessionID: string | undefined

        try {
          const client = (await bridge.getSdkClient(workspaceRoot.fsPath)) as unknown as SdkClient

          const created = unwrapSdkData(
            await client.session.create(
              {
                directory: workspaceRoot.fsPath,
                title: walkthroughName,
                permission: WALKTHROUGH_PERMISSION_RULESET,
              },
              { signal: abortController.signal },
            ),
          ) as { id?: string }

          sessionID = created.id
          if (!sessionID) {
            output.appendLine(
              `[CrumbPath] SDK debug: session.create returned ${JSON.stringify(created).slice(0, 500)}`,
            )
            throw new Error("OpenCode SDK: session.create did not return a session id")
          }

          const parsedModel = modelOverride ? parseModelOverride(modelOverride) : undefined
          if (modelOverride && !parsedModel) {
            output.appendLine(
              `[CrumbPath] Warning: invalid model override '${modelOverride}' (expected provider/model); ignoring.`,
            )
          }

          await client.session.prompt(
            {
              sessionID,
              directory: workspaceRoot.fsPath,
              agent: "walkthrough",
              ...(parsedModel ? { model: parsedModel } : {}),
              format: { type: "text" },
              parts: [{ type: "text", text: fullPrompt }],
            },
            { signal: abortController.signal },
          )

          cancelDisposable.dispose()
          if (token.isCancellationRequested) {
            output.appendLine("\n[CrumbPath] Generation cancelled by user.")
            return undefined
          }

          return { stdout: "", stderr: "", exitCode: 0 }
        } catch (err) {
          cancelDisposable.dispose()
          const msg = err instanceof Error ? err.message : String(err)
          logWarn(`crumbpath.generate: SDK path failed — ${msg}`)
          output.appendLine(`\n[CrumbPath] SDK error: ${msg}`)

          // Best-effort abort of the session if we have one.
          if (sessionID) {
            try {
              const client = (await bridge.getSdkClient(workspaceRoot.fsPath)) as unknown as SdkClient
              await client.session.abort({ sessionID }, { signal: abortController.signal })
            } catch {
              // ignore
            }
          }

          output.appendLine("[CrumbPath] Falling back to CLI mode.")
          // fall through to CLI below
        }
      }

      // CLI fallback
      // Note: do NOT attach to the server from the fallback path; the CLI is
      // intended to work standalone via cwd and avoids server instance routing.
      const args = buildRunArgs(
        fullPrompt,
        walkthroughName,
        modelOverride || undefined,
        false,
        bridge.port,
      )

      logInfo(`crumbpath.generate: opencode ${args.join(" ")}`)

      try {
        const cliResult = await bridge.runCli(workspaceRoot.fsPath, args, {
          cancellation: token,
          onStdout: (data) => output.appendLine(data.trimEnd()),
          onStderr: (data) => output.appendLine(`[stderr] ${data.trimEnd()}`),
        })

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

  if (!result) {
    treeProvider?.clearGenerating()
    return // cancelled or error
  }
  if (!result && strict) {
    treeProvider?.clearGenerating()
    throw new Error("Walkthrough generation failed or was cancelled")
  }

  if (result.exitCode !== 0) {
    logWarn(`crumbpath.generate: opencode exited with code ${result.exitCode}`)
    output.appendLine(`\n[CrumbPath] opencode exited with code ${result.exitCode}`)
    const msg =
      `CrumbPath: Walkthrough generation failed (exit code ${result.exitCode}). ` +
      "Check the 'CrumbPath OpenCode' output channel for details."
    treeProvider?.setGenerateError(walkthroughName, `Failed (exit ${result.exitCode})`)
    if (strict) throw new Error(msg)
    vscode.window.showErrorMessage(msg)
    return
  }

  // 10. Wait for the JSON output file
  output.appendLine("\n[CrumbPath] Waiting for output file...")
  const crumbpathDir = vscode.Uri.joinPath(workspaceRoot, ".crumbpath")
  const jsonUri = vscode.Uri.joinPath(crumbpathDir, `${walkthroughName}.json`)

  const rawJson = await waitForJsonFile(jsonUri)
  if (!rawJson) {
    logWarn("crumbpath.generate: output JSON file not found after timeout")
    const msg =
      `CrumbPath: Expected output at .crumbpath/${walkthroughName}.json but file was not found. ` +
      "Check the 'CrumbPath OpenCode' output channel."
    treeProvider?.setGenerateError(walkthroughName, "Output file not found")
    if (strict) throw new Error(msg)
    vscode.window.showErrorMessage(msg)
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
    const ui =
      "CrumbPath: Generated walkthrough failed validation. " +
      "Check the 'CrumbPath OpenCode' output channel."
    treeProvider?.setGenerateError(walkthroughName, "Validation failed")
    if (strict) throw new Error(`Generated walkthrough failed validation: ${msg}`)
    vscode.window.showErrorMessage(ui)
    return
  }

  // 12. Save to draft (cache-first: always save to workspaceState first)
  try {
    await store.saveDraft(walkthroughName, rawJson)
    logInfo(`crumbpath.generate: saved draft "${walkthroughName}"`)
    output.appendLine(`[CrumbPath] Saved as draft (cached): "${walkthroughName}"`)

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
    treeProvider?.setGenerateError(walkthroughName, "Save failed")
    if (strict) throw new Error(`Failed to save draft: ${msg}`)
    vscode.window.showErrorMessage(`CrumbPath: Failed to save draft — ${msg}`)
    return
  }

  // 13. Clear generating state and refresh tree view
  treeProvider?.clearGenerating()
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
