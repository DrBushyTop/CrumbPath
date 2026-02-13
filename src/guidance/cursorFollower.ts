// ---------------------------------------------------------------------------
// Cursor Follower — when `opencodeWalkthrough.followCursor` is enabled,
// moving the cursor into a highlighted node range updates the active focus.
//
// Design decisions:
//   - Uses cached decoration entries (no drift/symbol recomputation on each move).
//   - Only active when a walkthrough is loaded AND the setting is on.
//   - Follows the same register/unregister pattern as hoverProvider.ts.
//   - Avoids re-entrant loops: ignores selection changes caused by
//     programmatic navigation (TextEditorSelectionChangeKind.Command).
//
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L192
//       docs/walkthrough-extension/editor-guidance-ux.md#L199
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import type { GuidanceController } from "./guidanceController.js"
import { computeDecorationEntries } from "./decorations.js"
import { logInfo } from "../log.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalise a file path to workspace-relative for comparison with
 * decoration entry file paths.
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

/**
 * Check if a VS Code Position falls inside a walkthrough Range.
 */
function positionInRange(
  line: number,
  character: number,
  range: { start: { line: number; character: number }; end: { line: number; character: number } },
): boolean {
  if (line < range.start.line || line > range.end.line) return false
  if (line === range.start.line && character < range.start.character) return false
  if (line === range.end.line && character > range.end.character) return false
  return true
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/**
 * Register the cursor follower, respecting the `followCursor` setting.
 *
 * When enabled:
 *   - Subscribes to `onDidChangeTextEditorSelection`.
 *   - On each non-programmatic cursor move, checks whether the cursor is
 *     inside a decoration entry range for the current step.
 *   - If so, updates `guidanceController.setFocusNode()` (which fires
 *     `onDidChange` and updates decorations, hover, CodeLens, etc.).
 *
 * Returns a composite `Disposable` that can be used to tear down.
 */
export function registerCursorFollower(
  controller: GuidanceController,
): vscode.Disposable {
  const disposables: vscode.Disposable[] = []
  let selectionListener: vscode.Disposable | undefined

  function updateRegistration(): void {
    const enabled = vscode.workspace
      .getConfiguration("opencodeWalkthrough")
      .get<boolean>("followCursor", false)

    const isActive = controller.state.walkthrough !== undefined

    if (enabled && isActive && !selectionListener) {
      selectionListener = vscode.window.onDidChangeTextEditorSelection(
        (e) => handleSelectionChange(e, controller),
      )
    } else if ((!enabled || !isActive) && selectionListener) {
      selectionListener.dispose()
      selectionListener = undefined
    }
  }

  // Initial check
  updateRegistration()

  // Re-check when guidance state changes (walkthrough loaded/cleared)
  disposables.push(controller.onDidChange(() => updateRegistration()))

  // Re-check when the setting changes
  disposables.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("opencodeWalkthrough.followCursor")) {
        updateRegistration()
      }
    }),
  )

  return {
    dispose: () => {
      selectionListener?.dispose()
      for (const d of disposables) d.dispose()
    },
  }
}

// ---------------------------------------------------------------------------
// Selection change handler
// ---------------------------------------------------------------------------

/**
 * Handle a text editor selection change event.
 *
 * Skip programmatic selections (e.g. from `navigateToNode()`) to avoid
 * re-entrant focus updates.  Only process user-initiated cursor moves
 * (keyboard or mouse).
 */
function handleSelectionChange(
  event: vscode.TextEditorSelectionChangeEvent,
  controller: GuidanceController,
): void {
  // Ignore programmatic selections to avoid re-entrant loops
  if (event.kind === vscode.TextEditorSelectionChangeKind.Command) {
    return
  }

  const state = controller.state
  const wt = state.walkthrough
  if (!wt) return

  const step = wt.steps[state.activeStepIndex]
  if (!step) return

  // Use the primary (first) selection's active position
  const selection = event.selections[0]
  if (!selection) return

  const cursorLine = selection.active.line
  const cursorChar = selection.active.character

  // Normalise the editor file path for comparison
  const docPath = normalizeToRelative(event.textEditor.document.uri.fsPath)

  // Compute current decoration entries (cached by DecorationManager,
  // but we recompute here since we need the entries for matching).
  // Per spec: "do not recompute drift or symbol resolution on each cursor move"
  // — computeDecorationEntries is a pure, fast function that uses existing
  // node data; it does NOT trigger drift or symbol resolution.
  const entries = computeDecorationEntries(
    state.focusTarget,
    step.nodeIds,
    wt.nodes,
    (nodeId) => controller.getNodeDrift(nodeId),
    step,
  )

  // Find the first entry in this file whose range contains the cursor
  for (const entry of entries) {
    if (entry.file !== docPath) continue
    if (positionInRange(cursorLine, cursorChar, entry.range)) {
      // Only update if the hit node differs from the current focus
      if (entry.nodeId !== state.focusNodeId) {
        logInfo(
          `CursorFollower: cursor entered node "${entry.nodeId}" range`,
        )
        controller.setFocusNode(entry.nodeId)
      }
      return
    }
  }
}

// ---------------------------------------------------------------------------
// Exported for testing
// ---------------------------------------------------------------------------

export { handleSelectionChange as _handleSelectionChange }
export { positionInRange as _positionInRange }
