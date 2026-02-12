import * as vscode from "vscode"
import { initLogChannel, logInfo, logWarn } from "./log.js"
import { OpenCodeBridge } from "./opencode/bridge.js"
import { runDoctor } from "./opencode/doctor.js"
import { WalkthroughStore } from "./walkthrough/store.js"
import { WalkthroughTreeProvider, type RevealNodePayload } from "./walkthrough/treeView.js"
import { navigateToNode } from "./navigator/navigator.js"
import { WalkthroughWebview, type WebviewToExtMessage } from "./webview/index.js"
import { computeNodeDrift, type DriftReport } from "./walkthrough/drift.js"
import { computeReanalysisSignal, type ReanalysisSignal } from "./walkthrough/reanalysis.js"

/** Commands that remain stubs until their full implementation. */
const STUB_COMMANDS = [
  "crumbpath.regenerateStep",
  "crumbpath.publishToRepo",
  "crumbpath.exportMermaid",
] as const

/** Singleton walkthrough store — accessible for tests via `getWalkthroughStore()`. */
let store: WalkthroughStore | undefined

/** Singleton bridge — accessible for tests via `getOpenCodeBridge()`. */
let bridge: OpenCodeBridge | undefined

/** Singleton tree provider — accessible for tests via `getTreeProvider()`. */
let treeProvider: WalkthroughTreeProvider | undefined

/** Singleton webview viewer — accessible for tests via `getWebviewViewer()`. */
let webviewViewer: WalkthroughWebview | undefined

export function getWalkthroughStore(): WalkthroughStore | undefined {
  return store
}

export function getOpenCodeBridge(): OpenCodeBridge | undefined {
  return bridge
}

export function getTreeProvider(): WalkthroughTreeProvider | undefined {
  return treeProvider
}

export function getWebviewViewer(): WalkthroughWebview | undefined {
  return webviewViewer
}

export function activate(context: vscode.ExtensionContext) {
  // Create the shared output channel and register it for disposal
  const output = initLogChannel()
  context.subscriptions.push(output)

  logInfo("CrumbPath extension activated")

  // --- Walkthrough Store -----------------------------------------------------
  store = new WalkthroughStore()
  store.init(context)
  context.subscriptions.push(store)

  // --- OpenCode Bridge -------------------------------------------------------
  bridge = new OpenCodeBridge()
  context.subscriptions.push(bridge)

  // Check availability on activation (non-blocking)
  void checkOpenCodeAvailability(bridge)

  // Register Doctor command
  context.subscriptions.push(
    vscode.commands.registerCommand("crumbpath.doctor", () => runDoctor(bridge!)),
  )

  // --- Tree View (Activity Bar) -----------------------------------------------
  treeProvider = new WalkthroughTreeProvider(store)
  context.subscriptions.push(treeProvider)

  const treeView = vscode.window.createTreeView("crumbpath.walkthroughs", {
    treeDataProvider: treeProvider,
    showCollapseAll: true,
  })
  context.subscriptions.push(treeView)

  // Kick off the initial data load
  void treeProvider.refresh()

  // --- Tree View commands ----------------------------------------------------

  // Refresh: reload all walkthroughs and refresh tree
  context.subscriptions.push(
    vscode.commands.registerCommand("crumbpath.refreshWalkthroughs", () => {
      logInfo("Command: crumbpath.refreshWalkthroughs")
      return treeProvider!.refresh()
    }),
  )

  // Reveal Node: navigate to the node's source location
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "crumbpath.revealNode",
      async (payload: RevealNodePayload) => {
        logInfo(`Command: crumbpath.revealNode — node "${payload.nodeId}"`)

        const folders = vscode.workspace.workspaceFolders
        if (!folders || folders.length === 0) {
          vscode.window.showWarningMessage(
            "CrumbPath: no workspace folder open — cannot navigate.",
          )
          return
        }

        const result = await navigateToNode(payload.node, folders[0].uri)

        if (result.status === "file-not-found") {
          vscode.window.showWarningMessage(
            `CrumbPath: file not found — ${result.file}`,
          )
        } else if (result.status === "no-file") {
          vscode.window.showWarningMessage(
            `CrumbPath: node "${payload.nodeId}" has no file reference.`,
          )
        }
      },
    ),
  )

  // --- Walkthrough Webview Viewer -------------------------------------------
  webviewViewer = new WalkthroughWebview(context.extensionUri)
  context.subscriptions.push(webviewViewer)

  // Handle round-trip messages from the webview
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L184
  webviewViewer.onDidReceiveMessage((msg: WebviewToExtMessage) => {
    void handleWebviewMessage(msg, webviewViewer!)
  })

  // --- Command: crumbpath.generate -------------------------------------------
  // Spec: docs/walkthrough-extension/extension-architecture.md#L45
  // Minimal implementation: checks OpenCode availability, logs model override,
  // and reports readiness. Does NOT start a real generation session yet.
  context.subscriptions.push(
    vscode.commands.registerCommand("crumbpath.generate", async () => {
      logInfo("Command: crumbpath.generate")

      // 1. Check availability
      const available = await bridge!.checkAvailable()
      if (!available) {
        vscode.window.showErrorMessage(
          "CrumbPath: `opencode` is not installed or not on PATH. " +
            "Install it from https://opencode.ai and reload.",
        )
        return
      }

      // 2. Respect model override setting (read, log, but do not rewrite config)
      const modelOverride = vscode.workspace
        .getConfiguration("crumbpath")
        .get<string>("model", "")
      if (modelOverride) {
        logInfo(`crumbpath.generate: model override active — "${modelOverride}"`)
      } else {
        logInfo("crumbpath.generate: using default OpenCode model")
      }

      // 3. Stub response until full generation is implemented
      logInfo("crumbpath.generate: generation pipeline not yet wired")
      vscode.window.showInformationMessage(
        "CrumbPath: Generate Walkthrough is ready to use once OpenCode integration is complete." +
          (modelOverride ? ` Model override: ${modelOverride}` : ""),
      )
    }),
  )

  // --- Command: crumbpath.open -----------------------------------------------
  // Spec: docs/walkthrough-extension/extension-architecture.md#L48
  // Shows a QuickPick of walkthroughs from WalkthroughStore.loadAll() and
  // opens the selected walkthrough in the WalkthroughWebview viewer.
  context.subscriptions.push(
    vscode.commands.registerCommand("crumbpath.open", async () => {
      logInfo("Command: crumbpath.open")

      const all = await store!.loadAll()
      if (all.length === 0) {
        vscode.window.showInformationMessage(
          "CrumbPath: No walkthroughs found. Run 'Generate Walkthrough' first or add .crumbpath/*.json files.",
        )
        return
      }

      // Build QuickPick items
      const items = all.map((sw) => ({
        label: sw.name,
        description: sw.source === "draft" ? "(draft)" : "",
        detail: `${sw.walkthrough.nodes.length} nodes, ${sw.walkthrough.steps.length} steps`,
        stored: sw,
      }))

      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: "Select a walkthrough to open",
        matchOnDescription: true,
        matchOnDetail: true,
      })

      if (!picked) return // user cancelled

      logInfo(`crumbpath.open: opening "${picked.label}"`)
      webviewViewer!.open(picked.stored.walkthrough, picked.stored.name)
    }),
  )

  // --- Command: crumbpath.validateDrift --------------------------------------
  // Spec: docs/walkthrough-extension/extension-architecture.md#L49
  // Computes drift for all walkthroughs and shows a report in the output channel.
  context.subscriptions.push(
    vscode.commands.registerCommand("crumbpath.validateDrift", async () => {
      logInfo("Command: crumbpath.validateDrift")
      return runValidateDrift(store!, bridge!)
    }),
  )

  // Register stub commands for features not yet implemented
  for (const id of STUB_COMMANDS) {
    const disposable = vscode.commands.registerCommand(id, () => {
      logInfo(`Command invoked: ${id}`)
      vscode.window.showInformationMessage(`CrumbPath: ${id} is not yet implemented.`)
    })
    context.subscriptions.push(disposable)
  }

  // VS Code uses the return value of activate() as the extension's public API.
  // We return a small API surface for integration tests.
  return {
    getWalkthroughStore,
    getOpenCodeBridge,
    getTreeProvider,
    getWebviewViewer,
  }
}

export function deactivate() {
  webviewViewer?.dispose()
  webviewViewer = undefined

  treeProvider?.dispose()
  treeProvider = undefined

  store?.dispose()
  store = undefined

  bridge?.dispose()
  bridge = undefined
}

// ---------------------------------------------------------------------------
// Webview round-trip message handler
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L184
// ---------------------------------------------------------------------------

/**
 * Handle messages from the webview viewer panel.
 *
 * - nodeClick: navigate to the clicked node (same as tree node reveal)
 * - edgeClick: navigate to the edge's callsite evidence if available,
 *   otherwise navigate to from/to nodes
 * - stepChange: navigate to the step's focus target if present,
 *   else the first node in the step
 */
async function handleWebviewMessage(
  msg: WebviewToExtMessage,
  viewer: WalkthroughWebview,
): Promise<void> {
  const wt = viewer.walkthrough
  if (!wt) return

  const folders = vscode.workspace.workspaceFolders
  if (!folders || folders.length === 0) return

  const workspaceRoot = folders[0].uri

  switch (msg.type) {
    case "nodeClick": {
      const node = wt.nodes.find((n) => n.id === msg.nodeId)
      if (node) {
        logInfo(`Webview nodeClick: navigating to node "${msg.nodeId}"`)
        await navigateToNode(node, workspaceRoot)
      } else {
        logWarn(`Webview nodeClick: node "${msg.nodeId}" not found in walkthrough`)
      }
      break
    }

    case "edgeClick": {
      const edge = wt.edges.find((e) => e.from === msg.from && e.to === msg.to)

      // Prefer callsite evidence for edge navigation
      if (edge?.evidence?.callsite) {
        const cs = edge.evidence.callsite
        logInfo(`Webview edgeClick: navigating to callsite in ${cs.file}`)
        // Build a synthetic node pointing to the callsite location
        const syntheticNode = {
          id: `edge-${msg.from}-${msg.to}`,
          kind: "function" as const,
          label: cs.textSnippet ?? `${msg.from} -> ${msg.to}`,
          file: cs.file,
          range: cs.range,
        }
        await navigateToNode(syntheticNode, workspaceRoot)
      } else {
        // Fallback: navigate to the 'from' node, then the 'to' node
        logInfo(`Webview edgeClick: no callsite evidence, navigating to from/to nodes`)
        const fromNode = wt.nodes.find((n) => n.id === msg.from)
        const toNode = wt.nodes.find((n) => n.id === msg.to)
        // Navigate to 'to' node (the target of the edge)
        const targetNode = toNode ?? fromNode
        if (targetNode) {
          await navigateToNode(targetNode, workspaceRoot)
        }
      }
      break
    }

    case "stepChange": {
      // After step index has been updated by the webview, navigate to the
      // focus target for the new current step.
      const step = wt.steps[viewer.currentStepIndex]
      if (!step) break

      // Determine focus node: use step.focus.primaryNodeId if present,
      // else the first nodeId in the step.
      const focusNodeId = step.focus?.primaryNodeId ?? step.nodeIds[0]
      if (focusNodeId) {
        const node = wt.nodes.find((n) => n.id === focusNodeId)
        if (node) {
          logInfo(`Webview stepChange: navigating to focus node "${focusNodeId}"`)
          await navigateToNode(node, workspaceRoot)
        }
      }
      break
    }

    // "ready" and "toggleAscii" don't require navigation
    default:
      break
  }
}

/**
 * Non-blocking availability check. Shows an actionable error when opencode
 * is not found in the environment.
 */
async function checkOpenCodeAvailability(b: OpenCodeBridge): Promise<void> {
  const ok = await b.checkAvailable()
  if (!ok) {
    logWarn("opencode binary not found — walkthrough features will be unavailable")

    const action = await vscode.window.showErrorMessage(
      "CrumbPath: `opencode` is not installed or not on PATH. " +
        "Walkthrough generation requires opencode. " +
        "Install it from https://opencode.ai and reload.",
      "Open Install Instructions",
    )

    if (action === "Open Install Instructions") {
      void vscode.env.openExternal(vscode.Uri.parse("https://opencode.ai"))
    }
  }
}

// ---------------------------------------------------------------------------
// Validate Drift command
// Spec: docs/walkthrough-extension/extension-architecture.md#L49
// ---------------------------------------------------------------------------

/** Drift validation result returned by crumbpath.validateDrift. */
export interface ValidateDriftResult {
  walkthroughName: string
  driftReport: DriftReport
  reanalysis: ReanalysisSignal
}

/**
 * Compute drift for all walkthroughs and print a report to the output channel.
 * Returns the structured results so integration tests can assert on them.
 */
async function runValidateDrift(
  s: WalkthroughStore,
  _bridge: OpenCodeBridge,
): Promise<ValidateDriftResult[]> {
  const folders = vscode.workspace.workspaceFolders
  if (!folders || folders.length === 0) {
    vscode.window.showWarningMessage(
      "CrumbPath: No workspace folder open — cannot validate drift.",
    )
    return []
  }

  const workspaceRoot = folders[0].uri.fsPath

  const all = await s.loadAll()
  if (all.length === 0) {
    vscode.window.showInformationMessage(
      "CrumbPath: No walkthroughs found to validate.",
    )
    return []
  }

  const results: ValidateDriftResult[] = []
  const channel = vscode.window.createOutputChannel("CrumbPath Drift Report", { log: true })
  channel.show(true)

  channel.appendLine("=== CrumbPath Drift Report ===")
  channel.appendLine("")

  for (const sw of all) {
    channel.appendLine(`## Walkthrough: ${sw.name} (${sw.source})`)

    // Compute per-node drift
    const driftReport = computeNodeDrift(sw.walkthrough, workspaceRoot)

    // Print per-node results
    let unchangedCount = 0
    for (const [nodeId, result] of driftReport) {
      if (result.status === "unchanged") {
        unchangedCount++
        continue
      }
      channel.appendLine(`  [${result.status}] ${nodeId}: ${result.detail}`)
    }
    if (unchangedCount > 0) {
      channel.appendLine(`  [unchanged] ${unchangedCount} node(s)`)
    }

    // Compute reanalysis signal
    const reanalysis = computeReanalysisSignal({
      nodeStatuses: driftReport,
      edges: sw.walkthrough.edges,
      nodes: sw.walkthrough.nodes,
    })

    channel.appendLine("")
    if (reanalysis.reanalysisNeeded) {
      channel.appendLine(`  ⚠ Reanalysis recommended — triggers: ${reanalysis.triggers.join(", ")}`)
    } else {
      channel.appendLine("  ✓ Walkthrough appears current")
    }

    const m = reanalysis.metrics
    channel.appendLine(
      `  metrics: nodes=${m.totalNodes} drifted=${m.driftedNodes} (${(m.driftRatio * 100).toFixed(0)}%) ` +
        `edges=${m.totalEdges} broken=${m.brokenEdges} (${(m.brokenEdgeRatio * 100).toFixed(0)}%)`,
    )

    if (m.criticalMissingNodes.length > 0) {
      channel.appendLine(`  critical missing: ${m.criticalMissingNodes.join(", ")}`)
    }
    if (m.criticalBrokenEdges.length > 0) {
      channel.appendLine(`  critical broken edges: ${m.criticalBrokenEdges.join("; ")}`)
    }

    channel.appendLine("")
    results.push({ walkthroughName: sw.name, driftReport, reanalysis })
  }

  channel.appendLine("=== Drift report complete ===")

  logInfo(`crumbpath.validateDrift: validated ${results.length} walkthrough(s)`)
  return results
}
