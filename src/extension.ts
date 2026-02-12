import * as vscode from "vscode"
import { initLogChannel, logInfo } from "./log.js"

const COMMANDS = [
  "crumbpath.generate",
  "crumbpath.open",
  "crumbpath.validateDrift",
  "crumbpath.regenerateStep",
  "crumbpath.publishToRepo",
  "crumbpath.exportMermaid",
] as const

export function activate(context: vscode.ExtensionContext) {
  // Create the shared output channel and register it for disposal
  const output = initLogChannel()
  context.subscriptions.push(output)

  logInfo("CrumbPath extension activated")

  for (const id of COMMANDS) {
    const disposable = vscode.commands.registerCommand(id, () => {
      logInfo(`Command invoked: ${id}`)
      vscode.window.showInformationMessage(`CrumbPath: ${id} is not yet implemented.`)
    })
    context.subscriptions.push(disposable)
  }
}

export function deactivate() {}
