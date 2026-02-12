import * as vscode from "vscode"
import { initLogChannel, logInfo } from "./log.js"
import { WalkthroughStore } from "./walkthrough/store.js"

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

export function getWalkthroughStore(): WalkthroughStore | undefined {
  return store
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
  }
}

export function deactivate() {
  store?.dispose()
  store = undefined
}
