// ---------------------------------------------------------------------------
// Inline Notes Manager — shows a readable, multi-line CrumbPath note above the
// focused node without editing the file.
//
// Implementation uses VS Code's Comments API. A single comment thread is kept
// in sync with the focused node and is shown expanded above the function.
//
// This solves the readability issue of CodeLens (small font, single-line
// truncation) while still being a "virtual" overlay in the editor.
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import type { GuidanceController, GuidanceState } from "./guidanceController.js"
import { computePhantomText } from "./decorations.js"

export class InlineNotesManager implements vscode.Disposable {
  private readonly _controller: GuidanceController
  private readonly _commentController: vscode.CommentController
  private _thread: vscode.CommentThread | undefined

  private readonly _disposables: vscode.Disposable[] = []

  constructor(controller: GuidanceController) {
    this._controller = controller
    this._commentController = vscode.comments.createCommentController(
      "crumbpath.inlineNotes",
      "CrumbPath Notes",
    )

    // We don't support replying/editing; this is a read-only overlay.
    this._commentController.options = {
      placeHolder: "CrumbPath notes",
    }

    this._disposables.push(this._commentController)
    this._disposables.push(
      controller.onDidChange((state) => this._onStateChange(state)),
    )
    this._disposables.push(
      vscode.window.onDidChangeVisibleTextEditors(() =>
        this._onStateChange(this._controller.state),
      ),
    )
  }

  dispose(): void {
    this._clearThread()
    for (const d of this._disposables) d.dispose()
  }

  private _enabled(): boolean {
    // Re-use the existing toggle (was previously CodeLens/phantom comments)
    return vscode.workspace
      .getConfiguration("opencodeWalkthrough")
      .get<boolean>("showPhantomComments", true)
  }

  private _clearThread(): void {
    try {
      this._thread?.dispose()
    } catch {
      // ignore
    }
    this._thread = undefined
  }

  private _findVisibleEditorForFile(relPath: string): vscode.TextEditor | undefined {
    // Match the same normalization logic used by DecorationManager
    const folders = vscode.workspace.workspaceFolders
    const root = folders && folders.length > 0 ? folders[0].uri.fsPath : undefined

    for (const ed of vscode.window.visibleTextEditors) {
      const fsPath = ed.document.uri.fsPath
      if (!root) continue
      if (fsPath.startsWith(root)) {
        const relative = fsPath.slice(root.length)
        const norm = relative.startsWith("/") || relative.startsWith("\\")
          ? relative.slice(1)
          : relative
        if (norm === relPath) return ed
      }
    }
    return undefined
  }

  private _onStateChange(state: GuidanceState): void {
    if (!this._enabled()) {
      this._clearThread()
      return
    }

    const wt = state.walkthrough
    const focus = state.focusTarget
    if (!wt || !focus) {
      this._clearThread()
      return
    }

    const editor = this._findVisibleEditorForFile(focus.file)
    if (!editor) {
      // If the file isn't visible yet, keep things clean.
      this._clearThread()
      return
    }

    const node = wt.nodes.find((n) => n.id === focus.nodeId)
    const step = wt.steps[state.activeStepIndex]
    if (!node || !step) {
      this._clearThread()
      return
    }

    const text = computePhantomText(node, step, true)
    if (!text) {
      this._clearThread()
      return
    }

    const line = focus.range.start.line
    const uri = editor.document.uri

    // Re-create the thread when its anchor moves (simpler + robust).
    const needsNewThread =
      !this._thread ||
      this._thread.uri.toString() !== uri.toString() ||
      this._thread.range === undefined ||
      this._thread.range.start.line !== line

    const body = new vscode.MarkdownString(text, true)
    body.isTrusted = true

    const comment: vscode.Comment = {
      body,
      mode: vscode.CommentMode.Preview,
      // Non-empty author avoids VS Code showing a "Start discussion" header.
      author: { name: "CrumbPath" },
    }

    if (needsNewThread) {
      this._clearThread()
      this._thread = this._commentController.createCommentThread(
        uri,
        new vscode.Range(line, 0, line, 0),
        [comment],
      )
      this._thread.canReply = false
      this._thread.collapsibleState =
        vscode.CommentThreadCollapsibleState.Expanded
    }

    const thread = this._thread
    if (!thread) return
    thread.comments = [comment]
  }
}
