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
    backgroundColor: new vscode.ThemeColor(
      "editor.focusedStackFrameHighlightBackground",
    ),
    isWholeLine: true,
    overviewRulerColor: new vscode.ThemeColor("editorOverviewRuler.findMatchForeground"),
    overviewRulerLane: vscode.OverviewRulerLane.Center,
    gutterIconPath: undefined, // We use a gutter icon via the "crumbpath-focus" id
    // Non-color cue: border on the left side
    borderWidth: "0 0 0 3px",
    borderStyle: "solid",
    borderColor: new vscode.ThemeColor("editorBracketHighlight.foreground1"),
  })
}

function createStepNodeDecorationType(): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor(
      "editor.snippetTabstopHighlightBackground",
    ),
    isWholeLine: true,
    // Non-color cue: thin left border
    borderWidth: "0 0 0 2px",
    borderStyle: "solid",
    borderColor: new vscode.ThemeColor("editorBracketHighlight.foreground2"),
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
    overviewRulerColor: new vscode.ThemeColor("editorOverviewRuler.warningForeground"),
    overviewRulerLane: vscode.OverviewRulerLane.Right,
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

    // Listen for editor changes to re-apply decorations
    this._disposables.push(
      vscode.window.onDidChangeActiveTextEditor(() => this._applyCurrentDecorations()),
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

  private _applyCurrentDecorations(): void {
    const editor = vscode.window.activeTextEditor
    if (!editor) return

    const editorFile = this._normalizeEditorPath(editor)
    const byFile = groupByFile(this._currentEntries)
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

  private _clearAll(): void {
    this._currentEntries = []
    const editor = vscode.window.activeTextEditor
    if (!editor) return
    editor.setDecorations(this._focusDeco, [])
    editor.setDecorations(this._stepNodeDeco, [])
    editor.setDecorations(this._movedDeco, [])
    editor.setDecorations(this._pulseDeco, [])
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

    const editor = vscode.window.activeTextEditor
    if (!editor) return

    const editorFile = this._normalizeEditorPath(editor)
    if (editorFile !== state.focusTarget.file) return

    const vsRange = toVscodeRange(state.focusTarget.range)

    // Apply pulse
    editor.setDecorations(this._pulseDeco, [vsRange])

    // Clear after 300ms
    if (this._pulseTimer) clearTimeout(this._pulseTimer)
    this._pulseTimer = setTimeout(() => {
      editor.setDecorations(this._pulseDeco, [])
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
