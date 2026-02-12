import * as vscode from "vscode"

const COMMANDS = [
  "crumbpath.generate",
  "crumbpath.open",
  "crumbpath.validateDrift",
  "crumbpath.regenerateStep",
  "crumbpath.publishToRepo",
  "crumbpath.exportMermaid",
] as const

export function activate(context: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel("CrumbPath")
  output.appendLine("CrumbPath extension activated")

  for (const id of COMMANDS) {
    const disposable = vscode.commands.registerCommand(id, () => {
      output.appendLine(`Command invoked: ${id}`)
      vscode.window.showInformationMessage(`CrumbPath: ${id} is not yet implemented.`)
    })
    context.subscriptions.push(disposable)
  }

  context.subscriptions.push(output)
}

export function deactivate() {}
