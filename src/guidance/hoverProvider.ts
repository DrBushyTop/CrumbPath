// ---------------------------------------------------------------------------
// Hover Provider — shows compact Markdown hover on highlighted ranges.
//
// Content:
//   - Step title + position (e.g. "Step 3/8")
//   - Node label
//   - node.summaryMd (if present)
//   - Command links: Next, Prev, Open Viewer, Show In Graph
//
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L156
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import type { GuidanceController } from "./guidanceController.js"
import { computeDecorationEntries, type DecorationEntry } from "./decorations.js"
import type { Range } from "../walkthrough/types.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toVscodeRange(range: Range): vscode.Range {
  return new vscode.Range(
    range.start.line,
    range.start.character,
    range.end.line,
    range.end.character,
  )
}

/**
 * Normalize a file path to workspace-relative.
 */
function normalizeToRelative(fsPath: string): string {
  const folders = vscode.workspace.workspaceFolders
  if (folders && folders.length > 0) {
    const root = folders[0].uri.fsPath
    if (fsPath.startsWith(root)) {
      const relative = fsPath.slice(root.length)
      return relative.startsWith("/") || relative.startsWith("\\")
        ? relative.slice(1)
        : relative
    }
  }
  return fsPath
}

// ---------------------------------------------------------------------------
// HoverProvider
// ---------------------------------------------------------------------------

export class GuidanceHoverProvider implements vscode.HoverProvider {
  constructor(private readonly _controller: GuidanceController) {}

  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken,
  ): vscode.Hover | undefined {
    const state = this._controller.state
    const wt = state.walkthrough
    if (!wt) return undefined

    const step = wt.steps[state.activeStepIndex]
    if (!step) return undefined

    // Compute entries for current step
    const entries = computeDecorationEntries(
      state.focusTarget,
      step.nodeIds,
      wt.nodes,
      (nodeId) => this._controller.getNodeDrift(nodeId),
    )

    // Find an entry whose range contains the hover position in this file
    const docRelPath = normalizeToRelative(document.uri.fsPath)
    const hit = entries.find((entry) => {
      if (entry.file !== docRelPath) return false
      const vsRange = toVscodeRange(entry.range)
      return vsRange.contains(position)
    })

    if (!hit) return undefined

    // Build hover content
    const node = wt.nodes.find((n) => n.id === hit.nodeId)
    if (!node) return undefined

    const totalSteps = wt.steps.length
    const stepNum = state.activeStepIndex + 1
    const md = new vscode.MarkdownString("", true)
    md.isTrusted = true
    md.supportHtml = true

    // Step title + position
    md.appendMarkdown(`**${step.title}** — Step ${stepNum}/${totalSteps}\n\n`)

    // Node label
    md.appendMarkdown(`**Node:** ${node.label}\n\n`)

    // Summary or excerpt from narration
    if (node.summaryMd) {
      md.appendMarkdown(`${node.summaryMd}\n\n`)
    } else {
      // Short excerpt from step narration (first 120 chars)
      const excerpt =
        step.narrationMd.length > 120
          ? step.narrationMd.slice(0, 120) + "..."
          : step.narrationMd
      md.appendMarkdown(`*${excerpt}*\n\n`)
    }

    // Drift status if not unchanged
    const drift = this._controller.getNodeDrift(hit.nodeId)
    if (drift && drift !== "unchanged") {
      md.appendMarkdown(`⚠ Drift: **${drift}**\n\n`)
    }

    // Command links
    md.appendMarkdown("---\n\n")
    md.appendMarkdown(
      `[Next](command:crumbpath.next) · ` +
        `[Prev](command:crumbpath.prev) · ` +
        `[Open Viewer](command:crumbpath.open) · ` +
        `[Peek Notes](command:crumbpath.peekStepNotes)\n`,
    )

    return new vscode.Hover(md, toVscodeRange(hit.range))
  }
}

// ---------------------------------------------------------------------------
// Registration helper
// ---------------------------------------------------------------------------

/**
 * Register the hover provider, respecting the showHoverNotes setting.
 * Returns a disposable that can be used to unregister.
 */
export function registerHoverProvider(
  controller: GuidanceController,
): vscode.Disposable {
  const disposables: vscode.Disposable[] = []
  let registration: vscode.Disposable | undefined

  function updateRegistration(): void {
    const enabled = vscode.workspace
      .getConfiguration("opencodeWalkthrough")
      .get<boolean>("showHoverNotes", true)

    const isActive = controller.state.walkthrough !== undefined

    if (enabled && isActive && !registration) {
      registration = vscode.languages.registerHoverProvider(
        { scheme: "file" },
        new GuidanceHoverProvider(controller),
      )
    } else if ((!enabled || !isActive) && registration) {
      registration.dispose()
      registration = undefined
    }
  }

  // Initial registration check
  updateRegistration()

  // Re-check on state change
  disposables.push(controller.onDidChange(() => updateRegistration()))

  // Re-check on settings change
  disposables.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("opencodeWalkthrough.showHoverNotes")) {
        updateRegistration()
      }
    }),
  )

  return {
    dispose: () => {
      registration?.dispose()
      for (const d of disposables) d.dispose()
    },
  }
}
