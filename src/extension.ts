import * as vscode from "vscode"
import { initLogChannel, logInfo, logWarn, logError } from "./log.js"
import { OpenCodeBridge } from "./opencode/bridge.js"
import { getOpenCodeConfigDir } from "./opencode/configDir.js"
import { runGenerateWithInputs } from "./opencode/generate.js"
import { runDoctor } from "./opencode/doctor.js"
import { WalkthroughStore } from "./walkthrough/store.js"
import type { StoredWalkthrough } from "./walkthrough/store.js"
import { WalkthroughTreeProvider, WalkthroughTreeItem, type RevealNodePayload } from "./walkthrough/treeView.js"
import { navigateToNode, navigateToResolvedTarget } from "./navigator/navigator.js"
import type { NavigationDisplayOptions } from "./navigator/navigator.js"
import {
  selectEdgeCallsiteTarget,
  computeStepFocusTargets,
  computeAllFocusTargets,
  type IndexedTarget,
} from "./navigator/targets.js"
import { WalkthroughWebview, type WebviewToExtMessage } from "./webview/index.js"
import { computeNodeDrift, type DriftReport } from "./walkthrough/drift.js"
import { computeReanalysisSignal, type ReanalysisSignal } from "./walkthrough/reanalysis.js"
import { detectFallbackMode, type FallbackDetection } from "./walkthrough/fallback.js"
import {
  GuidanceController,
  DecorationManager,
  registerHoverProvider,
  InlineNotesManager,
  registerCursorFollower,
  registerPeekStepNotes,
} from "./guidance/index.js"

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

/** Singleton guidance controller — accessible for tests via `getGuidanceController()`. */
let guidanceController: GuidanceController | undefined

/** Singleton decoration manager. */
let decorationManager: DecorationManager | undefined

/** Singleton inline notes manager. */
let inlineNotesManager: InlineNotesManager | undefined

/**
 * Cached focus target list and current cursor position for Next/Prev.
 * Deprecated: now managed by GuidanceController. Kept for compatibility
 * during transition.
 */
let focusTargets: IndexedTarget[] = []
let focusCursor = 0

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

export function getGuidanceController(): GuidanceController | undefined {
  return guidanceController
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
  const configDir = getOpenCodeConfigDir(context.extensionPath)
  bridge = new OpenCodeBridge({ configDir })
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

  async function openStoredWalkthrough(
    stored: StoredWalkthrough,
    opts?: { stepIndex?: number; focusNodeId?: string },
  ): Promise<void> {
    // Compute drift on open (deterministic, one-shot)
    const folders = vscode.workspace.workspaceFolders
    let drift: DriftReport | undefined
    let reanalysis: ReanalysisSignal | undefined
    let fallback: FallbackDetection | undefined

    fallback = detectFallbackMode(stored.walkthrough)

    if (folders && folders.length > 0) {
      const workspaceRoot = folders[0].uri.fsPath
      drift = computeNodeDrift(stored.walkthrough, workspaceRoot)
      reanalysis = computeReanalysisSignal({
        nodeStatuses: drift,
        edges: stored.walkthrough.edges,
        nodes: stored.walkthrough.nodes,
      })
    }

    webviewViewer!.open(
      stored.walkthrough,
      stored.name,
      drift,
      reanalysis,
      fallback,
    )

    guidanceController?.setWalkthrough(stored.name, stored.walkthrough, drift)

    if (opts?.focusNodeId) {
      guidanceController?.setFocusNode(opts.focusNodeId)
    } else if (opts?.stepIndex !== undefined) {
      guidanceController?.setStepIndex(opts.stepIndex)
    }
  }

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

        // Update guidance state: set focus to the revealed node
        guidanceController?.setFocusNode(payload.nodeId)

        // Highlight in the Mermaid diagram
        webviewViewer?.highlightNode(payload.nodeId)

        const displayOpts = SPLIT_VIEW_OPTS
        const result = await navigateToNode(payload.node, folders[0].uri, undefined, displayOpts)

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

  // --- Guidance Controller (single source of truth for editor guidance) -----
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L20
  guidanceController = new GuidanceController()
  context.subscriptions.push(guidanceController)

  // --- Decoration Manager (decorations driven by guidance state) -----------
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L142
  decorationManager = new DecorationManager(guidanceController)
  context.subscriptions.push(decorationManager)

  // --- Hover Provider (compact Markdown hover on highlighted ranges) -------
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L156
  context.subscriptions.push(registerHoverProvider(guidanceController))

  // --- Inline Notes (readable multi-line overlay above focus node) ----------
  inlineNotesManager = new InlineNotesManager(guidanceController)
  context.subscriptions.push(inlineNotesManager)

  // --- Peek Step Notes command + content provider --------------------------
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L165
  context.subscriptions.push(registerPeekStepNotes(guidanceController, context))

  // --- Cursor Follower (follow cursor into highlighted ranges) -------------
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L192
  context.subscriptions.push(registerCursorFollower(guidanceController))

  // Handle round-trip messages from the webview
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L184
  webviewViewer.onDidReceiveMessage((msg: WebviewToExtMessage) => {
    void handleWebviewMessage(msg, webviewViewer!)
  })

  // --- Commands: crumbpath.next / crumbpath.prev ----------------------------
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L41
  // Advances/retreats through the computed focus target order.
  context.subscriptions.push(
    vscode.commands.registerCommand("crumbpath.next", () => {
      void advanceFocusCursor("next")
    }),
  )
  context.subscriptions.push(
    vscode.commands.registerCommand("crumbpath.prev", () => {
      void advanceFocusCursor("prev")
    }),
  )

  // --- Command: crumbpath.generate -------------------------------------------
  // Spec: docs/walkthrough-extension/extension-architecture.md#L45
  // Single-step generation pipeline: prompt → AI-generate title (small model) →
  // OpenCode run → parse → save draft → refresh → open viewer.
  context.subscriptions.push(
    vscode.commands.registerCommand("crumbpath.generate", async (args?: unknown) => {
      logInfo("Command: crumbpath.generate")

      // Check availability first and show actionable error if missing
      const available = await bridge!.checkAvailable()
      if (!available) {
        await showOpenCodeUnavailableMessage(bridge!, {
          context: "Generate Walkthrough",
        })
        return
      }

      await runGenerateWithInputs(
        {
          bridge: bridge!,
          store: store!,
          webviewViewer: webviewViewer!,
          guidanceController,
          treeProvider,
        },
        (args as unknown as Record<string, unknown> | undefined) ?? undefined,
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

      await openStoredWalkthrough(picked.stored)
    }),
  )

  // --- Command: crumbpath.openTreeItem ---------------------------------------
  // Open the walkthrough represented by a tree item (walkthrough/step/node).
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "crumbpath.openTreeItem",
      async (treeItem?: WalkthroughTreeItem) => {
        logInfo("Command: crumbpath.openTreeItem")

        if (!treeItem || !(treeItem instanceof WalkthroughTreeItem)) {
          // Fallback to the QuickPick-based open command
          await vscode.commands.executeCommand("crumbpath.open")
          return
        }

        const meta = treeItem.meta
        switch (meta.kind) {
          case "walkthrough":
            await openStoredWalkthrough(meta.stored)
            return
          case "step": {
            const stepIdx = meta.stored.walkthrough.steps.findIndex(
              (s) => s.id === meta.step.id,
            )
            await openStoredWalkthrough(meta.stored, {
              stepIndex: stepIdx >= 0 ? stepIdx : 0,
            })
            return
          }
          case "node":
            await openStoredWalkthrough(meta.stored, {
              focusNodeId: meta.node.id,
            })
            return
          default:
            return
        }
      },
    ),
  )

  // --- Command: crumbpath.peekStepNotesFromTree ------------------------------
  // Opens the walkthrough and shows the step narration (peek-notes doc).
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "crumbpath.peekStepNotesFromTree",
      async (treeItem?: WalkthroughTreeItem) => {
        logInfo("Command: crumbpath.peekStepNotesFromTree")

        if (!treeItem || !(treeItem instanceof WalkthroughTreeItem) || treeItem.meta.kind !== "step") {
          // Fallback: try the existing command (requires active step)
          await vscode.commands.executeCommand("crumbpath.peekStepNotes")
          return
        }

        const meta = treeItem.meta
        const stepIdx = meta.stored.walkthrough.steps.findIndex(
          (s) => s.id === meta.step.id,
        )
        await openStoredWalkthrough(meta.stored, {
          stepIndex: stepIdx >= 0 ? stepIdx : 0,
        })
        await vscode.commands.executeCommand("crumbpath.peekStepNotes")
      },
    ),
  )

  // --- Command: crumbpath.revealNodeFromTree ---------------------------------
  // Context-menu wrapper around crumbpath.revealNode.
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "crumbpath.revealNodeFromTree",
      async (treeItem?: WalkthroughTreeItem) => {
        logInfo("Command: crumbpath.revealNodeFromTree")

        if (!treeItem || !(treeItem instanceof WalkthroughTreeItem) || treeItem.meta.kind !== "node") {
          return
        }

        const payload: RevealNodePayload = {
          walkthroughName: treeItem.meta.stored.name,
          nodeId: treeItem.meta.node.id,
          node: treeItem.meta.node,
        }
        await vscode.commands.executeCommand("crumbpath.revealNode", payload)
      },
    ),
  )

  // --- Command: crumbpath.copyNodeId -----------------------------------------
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "crumbpath.copyNodeId",
      async (treeItem?: WalkthroughTreeItem) => {
        logInfo("Command: crumbpath.copyNodeId")

        if (!treeItem || !(treeItem instanceof WalkthroughTreeItem) || treeItem.meta.kind !== "node") {
          return
        }

        await vscode.env.clipboard.writeText(treeItem.meta.node.id)
        vscode.window.showInformationMessage(
          `CrumbPath: Copied node id "${treeItem.meta.node.id}"`,
        )
      },
    ),
  )

  // --- Command: crumbpath.deleteTreeItem -------------------------------------
  // Delete a walkthrough (draft or repo) from the tree.
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "crumbpath.deleteTreeItem",
      async (treeItem?: WalkthroughTreeItem) => {
        logInfo("Command: crumbpath.deleteTreeItem")

        if (!treeItem || !(treeItem instanceof WalkthroughTreeItem) || treeItem.meta.kind !== "walkthrough") {
          return
        }

        const stored = treeItem.meta.stored
        const label = stored.source === "draft" ? `${stored.name} (draft)` : stored.name
        const confirm = await vscode.window.showWarningMessage(
          `CrumbPath: Delete walkthrough "${label}"?`,
          { modal: true, detail: stored.source === "draft" ? "This removes the cached draft from this workspace." : "This deletes .crumbpath/<name>.json from your repository." },
          "Delete",
          "Cancel",
        )
        if (confirm !== "Delete") return

        try {
          if (stored.source === "draft") {
            await store!.deleteDraft(stored.name)
          } else {
            await store!.deleteRepoWalkthrough(stored.name)
          }

          if (guidanceController?.state.activeWalkthroughId === stored.name) {
            guidanceController.clear()
          }

          await treeProvider!.refresh()
          vscode.window.showInformationMessage(
            `CrumbPath: Deleted walkthrough "${label}"`,
          )
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          logError(`crumbpath.deleteTreeItem: error — ${msg}`)
          vscode.window.showErrorMessage(`CrumbPath: Failed to delete — ${msg}`)
        }
      },
    ),
  )

  // --- Command: crumbpath.saveToRepo ------------------------------------------
  // Persists a cached (draft) walkthrough to the repository as
  // `.crumbpath/<name>.json`. Triggered from the tree view context menu or
  // command palette.
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "crumbpath.saveToRepo",
      async (treeItem?: WalkthroughTreeItem) => {
        logInfo("Command: crumbpath.saveToRepo")

        // Determine the draft name — from tree item or QuickPick fallback
        let draftName: string | undefined

        if (
          treeItem instanceof WalkthroughTreeItem &&
          treeItem.meta.kind === "walkthrough" &&
          treeItem.meta.stored.source === "draft"
        ) {
          draftName = treeItem.meta.stored.name
        } else {
          // Fallback: show a QuickPick of all drafts
          const drafts = await store!.listDrafts()
          if (drafts.length === 0) {
            vscode.window.showInformationMessage(
              "CrumbPath: No cached (draft) walkthroughs to save.",
            )
            return
          }

          const pick = await vscode.window.showQuickPick(
            drafts.map((d) => ({
              label: d.name,
              detail: `${d.walkthrough.nodes.length} nodes, ${d.walkthrough.steps.length} steps`,
            })),
            { placeHolder: "Select a draft walkthrough to save in repository" },
          )
          if (!pick) return
          draftName = pick.label
        }

        // Attempt to save to repo
        try {
          const uri = await store!.saveToRepo(draftName)
          logInfo(`crumbpath.saveToRepo: saved "${draftName}" → ${uri.fsPath}`)

          // Refresh tree to reflect the source change (draft → repo)
          await treeProvider!.refresh()

          vscode.window.showInformationMessage(
            `CrumbPath: Walkthrough "${draftName}" saved to repository (.crumbpath/${draftName}.json).`,
          )
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)

          // Name collision — offer to overwrite
          if (msg.includes("already exists")) {
            const overwrite = await vscode.window.showWarningMessage(
              `CrumbPath: ${msg}`,
              "Overwrite",
              "Cancel",
            )
            if (overwrite === "Overwrite") {
              try {
                const uri = await store!.saveToRepo(draftName, true)
                logInfo(`crumbpath.saveToRepo: overwrote "${draftName}" → ${uri.fsPath}`)
                await treeProvider!.refresh()
                vscode.window.showInformationMessage(
                  `CrumbPath: Walkthrough "${draftName}" saved to repository (overwritten).`,
                )
              } catch (innerErr) {
                const innerMsg = innerErr instanceof Error ? innerErr.message : String(innerErr)
                logError(`crumbpath.saveToRepo: overwrite error — ${innerMsg}`)
                vscode.window.showErrorMessage(`CrumbPath: Failed to save — ${innerMsg}`)
              }
            }
          } else {
            logError(`crumbpath.saveToRepo: error — ${msg}`)
            vscode.window.showErrorMessage(`CrumbPath: Failed to save — ${msg}`)
          }
        }
      },
    ),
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
    getGuidanceController,
  }
}

export function deactivate() {
  decorationManager?.dispose()
  decorationManager = undefined

  inlineNotesManager?.dispose()
  inlineNotesManager = undefined

  guidanceController?.dispose()
  guidanceController = undefined

  webviewViewer?.dispose()
  webviewViewer = undefined

  treeProvider?.dispose()
  treeProvider = undefined

  store?.dispose()
  store = undefined

  bridge?.dispose()
  bridge = undefined

  focusTargets = []
  focusCursor = 0
}

// ---------------------------------------------------------------------------
// Split-view display options
// All navigation from the viewer opens code in a side pane (Beside) with
// preserveFocus so the walkthrough viewer keeps commanding position.
// ---------------------------------------------------------------------------

/** Display options for split-view navigation (always active). */
const SPLIT_VIEW_OPTS: NavigationDisplayOptions = {
  viewColumn: vscode.ViewColumn.Beside,
  preserveFocus: true,
}

// ---------------------------------------------------------------------------
// Webview round-trip message handler
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L184
// ---------------------------------------------------------------------------

/**
 * Handle messages from the webview viewer panel.
 *
 * - nodeClick: navigate to the clicked node (same as tree node reveal)
 * - edgeClick: navigate to the edge's best callsite target via target helpers
 * - stepChange: navigate to the step's focus target using deterministic ordering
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
        // Update guidance state
        guidanceController?.setFocusNode(msg.nodeId)
        // Highlight in the Mermaid diagram
        viewer.highlightNode(msg.nodeId)
        const displayOpts = SPLIT_VIEW_OPTS
        await navigateToNode(node, workspaceRoot, undefined, displayOpts)
      } else {
        logWarn(`Webview nodeClick: node "${msg.nodeId}" not found in walkthrough`)
      }
      break
    }

    case "edgeClick": {
      // Use target selection helpers to find the best callsite target
      const edge = wt.edges.find((e) => e.from === msg.from && e.to === msg.to)
      if (edge) {
        const target = selectEdgeCallsiteTarget(edge, wt.nodes)
        if (target) {
          logInfo(
            `Webview edgeClick: navigating to ${target.targetType ?? "fallback"} ` +
              `target in ${target.file}`,
          )
          const displayOpts = SPLIT_VIEW_OPTS
          await navigateToResolvedTarget(target, workspaceRoot, displayOpts)
        } else {
          logWarn(`Webview edgeClick: no target found for edge ${msg.from} -> ${msg.to}`)
        }
      } else {
        // Edge not found — try to navigate to 'to' node directly
        logInfo(`Webview edgeClick: edge not found, navigating to "to" node`)
        const toNode = wt.nodes.find((n) => n.id === msg.to)
        if (toNode) {
          const displayOpts = SPLIT_VIEW_OPTS
          await navigateToNode(toNode, workspaceRoot, undefined, displayOpts)
        }
      }
      break
    }

    case "stepChange": {
      // After step index has been updated by the webview, navigate to the
      // first focus target for the new current step using deterministic ordering.
      const step = wt.steps[viewer.currentStepIndex]
      if (!step) break

      // Update guidance state
      guidanceController?.setStepIndex(viewer.currentStepIndex)

      // Highlight the step's primary focus node in the Mermaid diagram
      const highlightNodeId = step.focus?.primaryNodeId ?? step.nodeIds[0]
      if (highlightNodeId) {
        viewer.highlightNode(highlightNodeId)
      }

      // Compute display options for split-view
      const displayOpts = SPLIT_VIEW_OPTS

      // Compute focus targets for this step and navigate to the first one
      const stepTargets = computeStepFocusTargets(step, wt.nodes)
      if (stepTargets.length > 0) {
        const target = stepTargets[0]
        logInfo(
          `Webview stepChange: navigating to focus target "${target.nodeId}" ` +
            `(${target.targetType ?? target.source})`,
        )
        await navigateToResolvedTarget(target, workspaceRoot, displayOpts)
      } else {
        // Absolute fallback: first node in the step
        const fallbackNodeId = step.focus?.primaryNodeId ?? step.nodeIds[0]
        if (fallbackNodeId) {
          const node = wt.nodes.find((n) => n.id === fallbackNodeId)
          if (node) {
            logInfo(`Webview stepChange: fallback navigation to node "${fallbackNodeId}"`)
            await navigateToNode(node, workspaceRoot, undefined, displayOpts)
          }
        }
      }

      // Refresh focus targets and set cursor to the start of this step
      refreshFocusTargets()
      const stepStart = focusTargets.findIndex(
        (ft) => ft.stepIndex === viewer.currentStepIndex,
      )
      focusCursor = stepStart >= 0 ? stepStart : 0
      break
    }

    // "ready" doesn't require navigation
    default:
      break
  }
}

// ---------------------------------------------------------------------------
// Focus target cursor (Next/Prev navigation)
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L41
// ---------------------------------------------------------------------------

/**
 * Recompute the cached focus target list from the current walkthrough.
 * Called when the walkthrough or step changes.
 */
function refreshFocusTargets(): void {
  const wt = webviewViewer?.walkthrough
  if (!wt) {
    focusTargets = []
    focusCursor = 0
    return
  }

  focusTargets = computeAllFocusTargets(wt.steps, wt.nodes)
  // Clamp cursor to valid range
  if (focusCursor >= focusTargets.length) {
    focusCursor = 0
  }
}

/**
 * Advance (or retreat) the focus cursor and navigate to the target.
 * Wraps around at boundaries. Uses the guidance controller when available.
 */
async function advanceFocusCursor(direction: "next" | "prev"): Promise<void> {
  // Prefer guidance controller for state management
  if (guidanceController?.state.walkthrough) {
    const target = guidanceController.advance(direction)
    if (!target) {
      logWarn("crumbpath.next/prev: no focus targets in guidance controller")
      return
    }

    // Highlight the active node in the Mermaid diagram
    if (target.nodeId && webviewViewer) {
      webviewViewer.highlightNode(target.nodeId)
    }

    const folders = vscode.workspace.workspaceFolders
    if (!folders || folders.length === 0) return

    const displayOpts = SPLIT_VIEW_OPTS
    await navigateToResolvedTarget(target, folders[0].uri, displayOpts)
    return
  }

  // Fallback to legacy path (for backwards compatibility)
  const wt = webviewViewer?.walkthrough
  if (!wt) {
    logWarn("crumbpath.next/prev: no walkthrough open")
    return
  }

  // Ensure focus targets are populated
  if (focusTargets.length === 0) {
    refreshFocusTargets()
  }

  if (focusTargets.length === 0) {
    logWarn("crumbpath.next/prev: no focus targets computed")
    return
  }

  const folders = vscode.workspace.workspaceFolders
  if (!folders || folders.length === 0) return

  // Advance cursor
  if (direction === "next") {
    focusCursor = (focusCursor + 1) % focusTargets.length
  } else {
    focusCursor = (focusCursor - 1 + focusTargets.length) % focusTargets.length
  }

  const entry = focusTargets[focusCursor]
  logInfo(
    `crumbpath.${direction}: cursor=${focusCursor} ` +
      `step=${entry.stepIndex} node="${entry.target.nodeId}"`,
  )

  const displayOpts = SPLIT_VIEW_OPTS
  await navigateToResolvedTarget(entry.target, folders[0].uri, displayOpts)
}

/**
 * Non-blocking availability check. Shows an actionable error when opencode
 * is not found in the environment.
 */
async function checkOpenCodeAvailability(b: OpenCodeBridge): Promise<void> {
  const ok = await b.checkAvailable()
  if (!ok) {
    logWarn("opencode binary not found — walkthrough features will be unavailable")

    await showOpenCodeUnavailableMessage(b, { context: "CrumbPath" })
  }
}

async function showOpenCodeUnavailableMessage(
  b: OpenCodeBridge,
  opts: { context: string },
): Promise<void> {
  const status = b.getStatus()
  const detail = status.availabilityError ? ` (${status.availabilityError})` : ""

  const action = await vscode.window.showErrorMessage(
    `CrumbPath: Can't find \`opencode\` in the VS Code extension host PATH${detail}. ` +
      `This is required for ${opts.context}.`,
    "Run Doctor",
    "Open Install Instructions",
  )

  if (action === "Run Doctor") {
    await runDoctor(b)
  }

  if (action === "Open Install Instructions") {
    void vscode.env.openExternal(vscode.Uri.parse("https://opencode.ai"))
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
  fallback: FallbackDetection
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
    results.push({ walkthroughName: sw.name, driftReport, reanalysis, fallback: detectFallbackMode(sw.walkthrough) })
  }

  channel.appendLine("=== Drift report complete ===")

  logInfo(`crumbpath.validateDrift: validated ${results.length} walkthrough(s)`)
  return results
}
