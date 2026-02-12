import * as vscode from "vscode"
import { initLogChannel, logInfo, logWarn } from "./log.js"
import { OpenCodeBridge } from "./opencode/bridge.js"
import { runDoctor } from "./opencode/doctor.js"
import { WalkthroughStore } from "./walkthrough/store.js"
import { WalkthroughTreeProvider, type RevealNodePayload } from "./walkthrough/treeView.js"
import { navigateToNode } from "./navigator/navigator.js"

const STUB_COMMANDS = [
  "crumbpath.generate",
  "crumbpath.open",
  "crumbpath.validateDrift",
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

export function getWalkthroughStore(): WalkthroughStore | undefined {
  return store
}

export function getOpenCodeBridge(): OpenCodeBridge | undefined {
  return bridge
}

export function getTreeProvider(): WalkthroughTreeProvider | undefined {
  return treeProvider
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
  }
}

export function deactivate() {
  treeProvider?.dispose()
  treeProvider = undefined

  store?.dispose()
  store = undefined

  bridge?.dispose()
  bridge = undefined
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
