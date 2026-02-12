// ---------------------------------------------------------------------------
// Peek Step Notes command — shows full narrationMd for the active step.
//
// Implementation: opens a temporary read-only Markdown document with the
// step's full narration. This is easier to test than a true peek view
// and provides a better reading experience.
//
// Command: crumbpath.peekStepNotes
// Title:   CrumbPath: Peek Step Notes
//
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L165
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import type { GuidanceController } from "./guidanceController.js"
import { logInfo, logWarn } from "../log.js"

/**
 * URI scheme for virtual peek-notes documents.
 */
export const PEEK_NOTES_SCHEME = "crumbpath-peek"

/**
 * Content provider for peek-notes virtual documents.
 * Serves the narration markdown from the guidance controller's active step.
 */
export class PeekNotesContentProvider
  implements vscode.TextDocumentContentProvider
{
  constructor(private readonly _controller: GuidanceController) {}

  provideTextDocumentContent(_uri: vscode.Uri): string {
    const step = this._controller.getActiveStep()
    if (!step) return "# No active step\n\nOpen a walkthrough and select a step first."

    const totalSteps = this._controller.getTotalSteps()
    const stepNum = this._controller.state.activeStepIndex + 1

    const lines = [
      `# ${step.title}`,
      "",
      `*Step ${stepNum} of ${totalSteps}*`,
      "",
      step.narrationMd,
    ]

    // Add checkpoint items if present
    if (step.checkpoints && step.checkpoints.length > 0) {
      lines.push("", "## Checkpoints", "")
      for (const cp of step.checkpoints) {
        lines.push(`- [ ] ${cp}`)
      }
    }

    return lines.join("\n")
  }
}

/**
 * Execute the Peek Step Notes command.
 * Opens a virtual Markdown document with the active step's narration.
 */
export async function peekStepNotes(
  controller: GuidanceController,
): Promise<void> {
  const step = controller.getActiveStep()
  if (!step) {
    logWarn("peekStepNotes: no active step")
    vscode.window.showWarningMessage(
      "CrumbPath: No active walkthrough step to peek.",
    )
    return
  }

  logInfo(`peekStepNotes: showing narration for step "${step.title}"`)

  // Build a URI for the virtual document. Use a timestamp-based query
  // to force VS Code to re-fetch content when the step changes.
  const uri = vscode.Uri.parse(
    `${PEEK_NOTES_SCHEME}:CrumbPath Step Notes.md?t=${Date.now()}`,
  )

  const doc = await vscode.workspace.openTextDocument(uri)
  await vscode.window.showTextDocument(doc, {
    preview: true,
    preserveFocus: false,
    viewColumn: vscode.ViewColumn.Beside,
  })
}

/**
 * Register the content provider and the peek command.
 * Returns a disposable for cleanup.
 */
export function registerPeekStepNotes(
  controller: GuidanceController,
  context: vscode.ExtensionContext,
): vscode.Disposable {
  const provider = new PeekNotesContentProvider(controller)
  const reg = vscode.workspace.registerTextDocumentContentProvider(
    PEEK_NOTES_SCHEME,
    provider,
  )

  const cmd = vscode.commands.registerCommand(
    "crumbpath.peekStepNotes",
    () => peekStepNotes(controller),
  )

  context.subscriptions.push(reg, cmd)

  return {
    dispose: () => {
      reg.dispose()
      cmd.dispose()
    },
  }
}
