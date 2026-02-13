import * as vscode from "vscode"
import type { OpenCodeBridge } from "./bridge.js"
import { logInfo } from "../log.js"

/**
 * Runs the `Walkthrough: Doctor` diagnostic and prints results to an output channel.
 *
 * Reports:
 * 1. opencode availability (binary found, version)
 * 2. Server lifecycle status (running, pid, lastUsed, idle TTL)
 * 3. Directory routing sanity check (workspace root, fixture file presence)
 * 4. Model override configuration
 */
export async function runDoctor(bridge: OpenCodeBridge): Promise<void> {
  const channel = vscode.window.createOutputChannel("CrumbPath Doctor", { log: true })
  channel.show(true)

  channel.appendLine("=== CrumbPath Doctor ===")
  channel.appendLine("")

  // 0. Environment snapshot
  channel.appendLine("## environment")
  channel.appendLine(`  platform: ${process.platform}`)
  channel.appendLine(`  remote:   ${vscode.env.remoteName ?? "local"}`)
  channel.appendLine(`  shell:    ${vscode.env.shell ?? "unknown"}`)
  channel.appendLine(`  PATH:     ${process.env.PATH ?? ""}`)
  channel.appendLine("")

  // 1. Availability
  channel.appendLine("## opencode availability")
  const available = await bridge.checkAvailable()
  const status = bridge.getStatus()

  if (available) {
    channel.appendLine(`  ✓ opencode found`)
    channel.appendLine(`  version: ${status.version}`)
  } else {
    channel.appendLine(`  ✗ opencode NOT found`)
    if (status.availabilityError) {
      channel.appendLine(`  error: ${status.availabilityError}`)
    }
    channel.appendLine("  Install opencode and ensure it is on PATH for the VS Code extension host.")
    channel.appendLine("  If it works in your terminal but not here, launch VS Code from that terminal so it inherits PATH.")
    channel.appendLine("  See: https://opencode.ai")
  }
  channel.appendLine("")

  // 2. Server lifecycle status
  channel.appendLine("## server lifecycle")
  channel.appendLine(`  mode:       ${status.mode}`)
  channel.appendLine(`  running:    ${status.serverRunning}`)
  channel.appendLine(`  pid:        ${status.serverPid ?? "n/a"}`)
  channel.appendLine(
    `  lastUsed:   ${status.lastUsed ? new Date(status.lastUsed).toISOString() : "n/a"}`,
  )
  channel.appendLine(`  idleTtlMs:  ${status.idleTtlMs}`)

  if (status.lastUsed && status.serverRunning) {
    const idleMs = Date.now() - status.lastUsed
    const remainingMs = Math.max(0, status.idleTtlMs - idleMs)
    channel.appendLine(`  idle:       ${Math.round(idleMs / 1000)}s`)
    channel.appendLine(`  ttl remaining: ${Math.round(remainingMs / 1000)}s`)
  }
  channel.appendLine("")

  // 3. Directory routing sanity check
  channel.appendLine("## directory routing")
  const workspaceFolders = vscode.workspace.workspaceFolders
  if (!workspaceFolders || workspaceFolders.length === 0) {
    channel.appendLine(`  ✗ No workspace folder open`)
  } else {
    const root = workspaceFolders[0]
    const rootPath = root.uri.fsPath
    channel.appendLine(`  workspace root: ${rootPath}`)

    // Check if .crumbpath directory exists as a basic sanity check
    const crumbpathUri = vscode.Uri.joinPath(root.uri, ".crumbpath")
    try {
      const stat = await vscode.workspace.fs.stat(crumbpathUri)
      if (stat.type & vscode.FileType.Directory) {
        channel.appendLine(`  ✓ .crumbpath/ directory exists`)
      } else {
        channel.appendLine(`  ✗ .crumbpath exists but is not a directory`)
      }
    } catch {
      channel.appendLine(`  △ .crumbpath/ directory not found (will be created on first generate)`)
    }

    // Show what directory would be sent in x-opencode-directory
    if (status.mode === "server" && status.serverRunning) {
      const client = bridge.getClientInfo(rootPath)
      channel.appendLine(`  x-opencode-directory: ${client.headers["x-opencode-directory"]}`)
      channel.appendLine(`  server url: ${client.baseUrl}`)
    } else if (status.mode === "cli") {
      channel.appendLine(`  CLI cwd would be: ${rootPath}`)
    }
  }
  channel.appendLine("")

  // 4. Model override configuration
  // Spec: docs/walkthrough-extension/extension-architecture.md#L155
  //       docs/walkthrough-extension/opencode-integration.md#L113
  channel.appendLine("## model override")
  const modelOverride = vscode.workspace
    .getConfiguration("crumbpath")
    .get<string>("model", "")

  if (modelOverride) {
    channel.appendLine(`  ✓ model override active: ${modelOverride}`)
    channel.appendLine("  (passed per-request; user config files are NOT modified)")
  } else {
    channel.appendLine("  △ no model override — using OpenCode's default model")
    channel.appendLine('  Tip: set "crumbpath.model" in settings to override (e.g. "provider/model")')
  }
  channel.appendLine("")

  channel.appendLine("=== Doctor complete ===")

  logInfo("Doctor command completed")
}
