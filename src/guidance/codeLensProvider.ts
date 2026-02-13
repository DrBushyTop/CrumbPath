// ---------------------------------------------------------------------------
// CodeLens Provider — shows walkthrough context on the focus node.
//
// Lenses on the focus target (definition preferred):
//   - Phantom text header: node description / step narration (inline header)
//
// The phantom text line replaces the old after-decoration approach.
// It renders as a CodeLens at the top of the focused function/node block,
// ensuring the description is always readable and never overflows the line.
//
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L169
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import type { GuidanceController } from "./guidanceController.js"
import type { Range } from "../walkthrough/types.js"
import { computePhantomText } from "./decorations.js"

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

    // Re-fire code lenses when phantom comment setting changes
    this._disposables.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("opencodeWalkthrough.showPhantomComments")) {
          this._onDidChangeCodeLenses.fire()
        }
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

    // Check whether phantom comments are enabled
    const phantomEnabled = this._isPhantomEnabled()

    const vsRange = toVscodeRange(state.focusTarget.range)
    // Use just the first line of the range for the CodeLens position
    const lensRange = new vscode.Range(
      vsRange.start.line,
      0,
      vsRange.start.line,
      0,
    )

    const activeStep = state.walkthrough.steps[state.activeStepIndex]

    const lenses: vscode.CodeLens[] = []

    function wrapCommentLines(text: string, maxWidth: number, maxLines: number): string[] {
      const words = text.split(/\s+/).filter((w) => w.length > 0)
      const lines: string[] = []
      let current = ""

      for (const w of words) {
        if (current.length === 0) {
          current = w
          continue
        }
        if ((current + " " + w).length <= maxWidth) {
          current += " " + w
        } else {
          lines.push(current)
          current = w
          if (lines.length >= maxLines) break
        }
      }
      if (lines.length < maxLines && current.length > 0) {
        lines.push(current)
      }

      if (lines.length > maxLines) {
        return lines.slice(0, maxLines)
      }

      // If we had to stop early, add an ellipsis to the last line
      if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
        lines[maxLines - 1] = lines[maxLines - 1].replace(/\.*$/, "")
        if (!lines[maxLines - 1].endsWith("...")) {
          lines[maxLines - 1] = lines[maxLines - 1].replace(/\s+$/, "") + "..."
        }
      }

      return lines
    }

    // -- Phantom text header (inline description at top of the block) ------
    // Shows the node summary or step narration as a readable header line.
    if (phantomEnabled) {
      const focusNode = state.walkthrough.nodes.find(
        (n) => n.id === state.focusNodeId,
      )
      if (focusNode) {
        const phantomText = computePhantomText(focusNode, activeStep, true)
        if (phantomText) {
          const wrapped = wrapCommentLines(phantomText, 72, 4)
          const first = wrapped[0]
          const rest = wrapped.slice(1)

          lenses.push(
            new vscode.CodeLens(lensRange, {
              title: `// CrumbPath: ${first}`,
              command: "crumbpath.peekStepNotes",
              tooltip: "CrumbPath: Node description (click to peek step notes)",
            }),
          )

          for (const line of rest) {
            lenses.push(
              new vscode.CodeLens(lensRange, {
                title: `//            ${line}`,
                command: "crumbpath.peekStepNotes",
                tooltip: "CrumbPath: Node description (click to peek step notes)",
              }),
            )
          }
        }
      }
    }

    return lenses
  }

  // ---- Private ----------------------------------------------------------

  /**
   * Check whether phantom inline comments are enabled.
   * Reads the `opencodeWalkthrough.showPhantomComments` setting.
   */
  private _isPhantomEnabled(): boolean {
    const config = vscode.workspace.getConfiguration("opencodeWalkthrough")
    return config.get<boolean>("showPhantomComments", true)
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
