// ---------------------------------------------------------------------------
// Decoration Manager — applies VS Code editor decorations driven by
// guidance state changes.
//
// Creates decoration types for:
//   - Focus target: strong background highlight + gutter marker
//   - Step nodes: subtle background highlight
//   - Moved/drift: outline style with non-color cue (border)
//   - Focus pulse: brief additional decoration on focus change
//
// Phantom text (node descriptions) are rendered via CodeLens instead of
// inline after-decorations, to avoid line overflow issues.
// See codeLensProvider.ts for the phantom text header implementation.
//
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L142
//       docs/walkthrough-extension/editor-guidance-ux.md#L178
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import type { GuidanceController, GuidanceState } from "./guidanceController.js"
import {
  computeDecorationEntries,
  groupByFile,
  type DecorationEntry,
} from "./decorations.js"
import type { Range } from "../walkthrough/types.js"
import { logInfo } from "../log.js"

// ---------------------------------------------------------------------------
// Decoration type definitions
// ---------------------------------------------------------------------------

/** Convert our 0-based Range to a VS Code Range. */
function toVscodeRange(range: Range): vscode.Range {
  return new vscode.Range(
    range.start.line,
    range.start.character,
    range.end.line,
    range.end.character,
  )
}

function createFocusDecorationType(): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    // Keep highlight subtle: a single left gutter bar.
    isWholeLine: true,
    borderWidth: "0 0 0 3px",
    borderStyle: "solid",
    borderColor: new vscode.ThemeColor("editorWarning.foreground"),
  })
}

function createStepNodeDecorationType(): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    // Even more subtle than focus: a thin, neutral left bar.
    isWholeLine: true,
    borderWidth: "0 0 0 1px",
    borderStyle: "solid",
    borderColor: new vscode.ThemeColor("editorLineNumber.foreground"),
  })
}

function createMovedDecorationType(): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    // Drift-aware: outline style distinct from changed
    // Non-color cue: dashed border
    borderWidth: "1px",
    borderStyle: "dashed",
    borderColor: new vscode.ThemeColor("editorWarning.foreground"),
    isWholeLine: true,
  })
}

function createPulseDecorationType(): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor(
      "editor.findMatchHighlightBackground",
    ),
    isWholeLine: true,
    // Brief flash — will be removed after a short timeout
  })
}

// ---------------------------------------------------------------------------
// DecorationManager
// ---------------------------------------------------------------------------

export class DecorationManager implements vscode.Disposable {
  private _focusDeco: vscode.TextEditorDecorationType
  private _stepNodeDeco: vscode.TextEditorDecorationType
  private _movedDeco: vscode.TextEditorDecorationType
  private _pulseDeco: vscode.TextEditorDecorationType

  private _pulseTimer: ReturnType<typeof setTimeout> | undefined
  private _disposables: vscode.Disposable[] = []
  private _controller: GuidanceController

  constructor(controller: GuidanceController) {
    this._controller = controller
    this._focusDeco = createFocusDecorationType()
    this._stepNodeDeco = createStepNodeDecorationType()
    this._movedDeco = createMovedDecorationType()
    this._pulseDeco = createPulseDecorationType()

    // Listen for state changes
    this._disposables.push(
      controller.onDidChange((state) => this._onStateChange(state)),
    )

    // Listen for editor changes to re-apply decorations.
    // onDidChangeActiveTextEditor fires when the user switches tabs.
    // onDidChangeVisibleTextEditors fires when editors are added/removed
    // (e.g. a file opened with preserveFocus in a split pane).
    this._disposables.push(
      vscode.window.onDidChangeActiveTextEditor(() => this._applyCurrentDecorations()),
    )
    this._disposables.push(
      vscode.window.onDidChangeVisibleTextEditors(() => this._applyCurrentDecorations()),
    )
  }

  /** Current decoration entries (exposed for testing). */
  private _currentEntries: DecorationEntry[] = []

  dispose(): void {
    this._focusDeco.dispose()
    this._stepNodeDeco.dispose()
    this._movedDeco.dispose()
    this._pulseDeco.dispose()
    if (this._pulseTimer) clearTimeout(this._pulseTimer)
    for (const d of this._disposables) d.dispose()
  }

  // ---- Private ------------------------------------------------------------

  private _onStateChange(state: GuidanceState): void {
    const wt = state.walkthrough
    if (!wt) {
      this._clearAll()
      return
    }

    const step = wt.steps[state.activeStepIndex]
    if (!step) {
      this._clearAll()
      return
    }

    const previousFocusNodeId = this._currentEntries.find(
      (e) => e.category === "focus",
    )?.nodeId

    this._currentEntries = computeDecorationEntries(
      state.focusTarget,
      step.nodeIds,
      wt.nodes,
      (nodeId) => this._controller.getNodeDrift(nodeId),
      step,
    )

    this._applyCurrentDecorations()

    // Focus pulse: if focus node changed, fire pulse
    if (
      state.focusTarget &&
      state.focusNodeId !== previousFocusNodeId &&
      previousFocusNodeId !== undefined
    ) {
      this._firePulse(state)
    }
  }

  /**
   * Apply decorations to all visible text editors, not just the active one.
   *
   * This is critical for the "preserveFocus" scenario: when the user clicks
   * a node link in the webview, the file opens with `preserveFocus: true`
   * so focus stays in the webview panel.  The opened editor is *visible*
   * but not *active*, so limiting decorations to `activeTextEditor` would
   * miss it entirely.  Iterating `visibleTextEditors` covers both cases.
   */
  private _applyCurrentDecorations(): void {
    const editors = vscode.window.visibleTextEditors
    if (editors.length === 0) return

    const byFile = groupByFile(this._currentEntries)

    for (const editor of editors) {
      const editorFile = this._normalizeEditorPath(editor)
      const fileEntries = byFile.get(editorFile) ?? []

      const focusRanges: vscode.Range[] = []
      const stepNodeRanges: vscode.Range[] = []
      const movedRanges: vscode.Range[] = []

      for (const entry of fileEntries) {
        const vsRange = toVscodeRange(entry.range)
        switch (entry.category) {
          case "focus":
            focusRanges.push(vsRange)
            break
          case "step-node":
            stepNodeRanges.push(vsRange)
            break
          case "moved":
            movedRanges.push(vsRange)
            break
        }
      }

      editor.setDecorations(this._focusDeco, focusRanges)
      editor.setDecorations(this._stepNodeDeco, stepNodeRanges)
      editor.setDecorations(this._movedDeco, movedRanges)
    }
  }

  private _clearAll(): void {
    this._currentEntries = []
    for (const editor of vscode.window.visibleTextEditors) {
      editor.setDecorations(this._focusDeco, [])
      editor.setDecorations(this._stepNodeDeco, [])
      editor.setDecorations(this._movedDeco, [])
      editor.setDecorations(this._pulseDeco, [])
    }
  }

  private _firePulse(state: GuidanceState): void {
    // Check settings
    const config = vscode.workspace.getConfiguration("opencodeWalkthrough")
    if (!config.get<boolean>("enableFocusPulse", true)) return

    // Respect workbench.reduceMotion
    const workbenchConfig = vscode.workspace.getConfiguration("workbench")
    const reduceMotion = workbenchConfig.get<string>("reduceMotion", "off")
    if (reduceMotion === "on") return

    if (!state.focusTarget) return

    const vsRange = toVscodeRange(state.focusTarget.range)

    // Find the visible editor showing the focus target file
    const targetEditor = vscode.window.visibleTextEditors.find(
      (e) => this._normalizeEditorPath(e) === state.focusTarget!.file,
    )
    if (!targetEditor) return

    // Apply pulse
    targetEditor.setDecorations(this._pulseDeco, [vsRange])

    // Clear after 300ms
    if (this._pulseTimer) clearTimeout(this._pulseTimer)
    this._pulseTimer = setTimeout(() => {
      targetEditor.setDecorations(this._pulseDeco, [])
      this._pulseTimer = undefined
    }, 300)

    logInfo("DecorationManager: focus pulse fired")
  }

  /**
   * Normalize the editor's file path to a workspace-relative path for
   * comparison with decoration entry file paths.
   */
  private _normalizeEditorPath(editor: vscode.TextEditor): string {
    const fsPath = editor.document.uri.fsPath
    const folders = vscode.workspace.workspaceFolders
    if (folders && folders.length > 0) {
      const root = folders[0].uri.fsPath
      if (fsPath.startsWith(root)) {
        // Return workspace-relative path (without leading separator)
        const relative = fsPath.slice(root.length)
        return relative.startsWith("/") || relative.startsWith("\\")
          ? relative.slice(1)
          : relative
      }
    }
    return fsPath
  }
}
