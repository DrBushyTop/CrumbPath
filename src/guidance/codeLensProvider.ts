// ---------------------------------------------------------------------------
// CodeLens Provider — shows walkthrough context on the focus node.
//
// Lenses on the focus target (definition preferred):
//   - "Walkthrough: Step X/Y"
//   - Next / Prev
//   - Open Viewer
//   - Show In Graph (stub)
//
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L169
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import type { GuidanceController } from "./guidanceController.js"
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
// GuidanceCodeLensProvider
// ---------------------------------------------------------------------------

export class GuidanceCodeLensProvider implements vscode.CodeLensProvider {
  private _onDidChangeCodeLenses = new vscode.EventEmitter<void>()
  readonly onDidChangeCodeLenses: vscode.Event<void> =
    this._onDidChangeCodeLenses.event

  private _disposables: vscode.Disposable[] = []

  constructor(private readonly _controller: GuidanceController) {
    // Re-fire code lenses on state change
    this._disposables.push(
      _controller.onDidChange(() => {
        this._onDidChangeCodeLenses.fire()
      }),
    )
  }

  provideCodeLenses(
    document: vscode.TextDocument,
    _token: vscode.CancellationToken,
  ): vscode.CodeLens[] {
    const state = this._controller.state
    if (!state.walkthrough || !state.focusTarget) return []

    // Only show lenses on the file containing the focus target
    const docRelPath = normalizeToRelative(document.uri.fsPath)
    if (docRelPath !== state.focusTarget.file) return []

    const vsRange = toVscodeRange(state.focusTarget.range)
    // Use just the first line of the range for the CodeLens position
    const lensRange = new vscode.Range(
      vsRange.start.line,
      0,
      vsRange.start.line,
      0,
    )

    const totalSteps = state.walkthrough.steps.length
    const stepNum = state.activeStepIndex + 1

    const lenses: vscode.CodeLens[] = [
      // Step indicator
      new vscode.CodeLens(lensRange, {
        title: `$(book) Walkthrough: Step ${stepNum}/${totalSteps}`,
        command: "",
        tooltip: state.walkthrough.steps[state.activeStepIndex]?.title ?? "",
      }),
      // Next
      new vscode.CodeLens(lensRange, {
        title: "$(arrow-right) Next",
        command: "crumbpath.next",
        tooltip: "Go to next focus target",
      }),
      // Prev
      new vscode.CodeLens(lensRange, {
        title: "$(arrow-left) Prev",
        command: "crumbpath.prev",
        tooltip: "Go to previous focus target",
      }),
      // Open Viewer
      new vscode.CodeLens(lensRange, {
        title: "$(open-preview) Open Viewer",
        command: "crumbpath.open",
        tooltip: "Open walkthrough viewer",
      }),
      // Show In Graph (future — same command for now)
      new vscode.CodeLens(lensRange, {
        title: "$(type-hierarchy) Show In Graph",
        command: "crumbpath.open",
        tooltip: "Show this node in the graph view",
      }),
    ]

    return lenses
  }

  dispose(): void {
    this._onDidChangeCodeLenses.dispose()
    for (const d of this._disposables) d.dispose()
  }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

export function registerCodeLensProvider(
  controller: GuidanceController,
): vscode.Disposable {
  const provider = new GuidanceCodeLensProvider(controller)
  const registration = vscode.languages.registerCodeLensProvider(
    { scheme: "file" },
    provider,
  )

  return {
    dispose: () => {
      registration.dispose()
      provider.dispose()
    },
  }
}
