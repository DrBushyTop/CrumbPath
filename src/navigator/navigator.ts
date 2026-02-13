// ---------------------------------------------------------------------------
// Navigator – opens a walkthrough node's source file and reveals the target
// range in the editor.  Falls back to symbol lookup via VS Code language
// features when the stored range is stale or missing.
//
// Task 5 – file/range navigation + symbol fallback.
// Spec: docs/walkthrough-extension/extension-architecture.md#L16
//       docs/walkthrough-extension/walkthrough-format.md#L39
//       docs/walkthrough-extension/extension-architecture.md#L101
//       docs/walkthrough-extension/extension-architecture.md#L132
//
// Reusable by both TreeView and Webview consumers.
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import { logInfo, logWarn } from "../log.js"
import type { WalkthroughNode, SymbolInfo, Range } from "../walkthrough/types.js"
import type { ResolvedTarget } from "./targets.js"
import { selectNodePrimaryTarget } from "./targets.js"

// ---- Result type ----------------------------------------------------------

/** Outcome of a navigation attempt. */
export type NavigationResult =
  | { status: "ok"; method: "range" | "symbol" | "fallback" | "target" }
  | { status: "file-not-found"; file: string }
  | { status: "no-file"; nodeId: string }
  | { status: "symbol-not-found"; symbol: SymbolInfo }

/** Options controlling how a navigation opens in the editor. */
export interface NavigationDisplayOptions {
  /** Which editor column to open the document in. */
  viewColumn?: vscode.ViewColumn
  /** When true, the editor opened by this call will not take focus. */
  preserveFocus?: boolean
}

// ---- Helpers --------------------------------------------------------------

/** Convert our 0-based Range type to a VS Code Range. */
function toVscodeRange(range: Range): vscode.Range {
  return new vscode.Range(
    range.start.line,
    range.start.character,
    range.end.line,
    range.end.character,
  )
}

/**
 * Check whether the stored range is usable in the given document.
 *
 * A range is considered stale when:
 * - it is undefined or has zero span (start === end at 0:0)
 * - it exceeds the document line count (out of bounds)
 */
function isRangeUsable(range: Range | undefined, doc: vscode.TextDocument): boolean {
  if (!range) return false

  const vsRange = toVscodeRange(range)

  // Zero-span sentinel (0:0–0:0) means "no range recorded"
  if (vsRange.isEmpty && vsRange.start.line === 0 && vsRange.start.character === 0) {
    return false
  }

  // Out of bounds — the file has fewer lines than the range references
  if (vsRange.start.line >= doc.lineCount) {
    return false
  }

  return true
}

// ---- Symbol fallback ------------------------------------------------------

/**
 * Score a VS Code DocumentSymbol against a walkthrough SymbolInfo.
 * Higher is better; -1 means "no match".
 */
function scoreSymbol(docSymbol: vscode.DocumentSymbol, target: SymbolInfo): number {
  // Name must match (case-sensitive)
  if (docSymbol.name !== target.name) return -1

  let score = 1

  // Bonus for matching kind (if specified)
  if (target.kind) {
    const kindName = vscode.SymbolKind[docSymbol.kind]
    if (kindName?.toLowerCase() === target.kind.toLowerCase()) {
      score += 2
    }
  }

  // Bonus for matching container name (if specified)
  // DocumentSymbol doesn't have containerName directly, but we check parent
  // context via the nested structure in findBestSymbol below.

  return score
}

/**
 * Walk a (potentially nested) DocumentSymbol tree to find the best match
 * for the target symbol, considering containerName.
 */
function findBestSymbol(
  symbols: vscode.DocumentSymbol[],
  target: SymbolInfo,
  containerName?: string,
): vscode.DocumentSymbol | undefined {
  let best: vscode.DocumentSymbol | undefined
  let bestScore = -1

  for (const sym of symbols) {
    let s = scoreSymbol(sym, target)

    // Bonus for matching containerName
    if (s > 0 && target.containerName && containerName === target.containerName) {
      s += 1
    }

    if (s > bestScore) {
      bestScore = s
      best = sym
    }

    // Recurse into children (pass current symbol name as containerName)
    if (sym.children.length > 0) {
      const childMatch = findBestSymbol(sym.children, target, sym.name)
      if (childMatch) {
        const childScore = scoreSymbol(childMatch, target)
        const childContainerBonus =
          target.containerName && sym.name === target.containerName ? 1 : 0
        if (childScore + childContainerBonus > bestScore) {
          bestScore = childScore + childContainerBonus
          best = childMatch
        }
      }
    }
  }

  return best
}

/**
 * Use VS Code language features to locate a symbol in the given document.
 *
 * Spec: docs/walkthrough-extension/extension-architecture.md#L132
 * Uses `vscode.executeDocumentSymbolProvider` (preferred programmatic API).
 */
async function lookupSymbol(
  docUri: vscode.Uri,
  symbol: SymbolInfo,
): Promise<vscode.Range | undefined> {
  const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
    "vscode.executeDocumentSymbolProvider",
    docUri,
  )

  if (!symbols || symbols.length === 0) {
    return undefined
  }

  const match = findBestSymbol(symbols, symbol)
  return match?.selectionRange ?? match?.range
}

// ---- Public API -----------------------------------------------------------

/**
 * Navigate to a walkthrough node's source location in the editor.
 *
 * Strategy (targets-first, then range-first, symbol fallback):
 * 1. If `node.targets` is present, select the primary target via target
 *    selection logic and navigate to it.
 * 2. Resolve `node.file` relative to `workspaceRoot`.
 * 3. Open the document.
 * 4. If `node.range` is present and usable → reveal it.
 * 5. Otherwise, if `node.symbol` is present → look up via
 *    `vscode.executeDocumentSymbolProvider` and reveal the best match.
 * 6. If neither works → open the file at the top.
 *
 * @param node           - The walkthrough node to navigate to.
 * @param workspaceRoot  - Absolute URI of the workspace root.
 * @param preferType     - Optional target type preference for selection.
 * @param displayOpts    - Optional display options (viewColumn, preserveFocus).
 * @returns The outcome of the navigation attempt.
 */
export async function navigateToNode(
  node: WalkthroughNode,
  workspaceRoot: vscode.Uri,
  preferType?: "definition" | "callsite" | "related",
  displayOpts?: NavigationDisplayOptions,
): Promise<NavigationResult> {
  // -- Try node.targets first (guided UX) ---------------------------------
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L48
  if (node.targets && node.targets.length > 0) {
    const resolved = selectNodePrimaryTarget(node, preferType)
    if (resolved) {
      const result = await navigateToResolvedTarget(resolved, workspaceRoot, displayOpts)
      if (result.status === "ok") {
        return result
      }
      // If target navigation failed (file not found), fall through to
      // legacy file/range/symbol strategy
      logWarn(
        `Navigator: target navigation failed for node "${node.id}", ` +
          `falling back to file/range/symbol`,
      )
    }
  }

  // -- Guard: node has no file reference ----------------------------------
  if (!node.file) {
    logWarn(`Navigator: node "${node.id}" has no file property`)
    return { status: "no-file", nodeId: node.id }
  }

  // -- Resolve the file URI -----------------------------------------------
  const fileUri = vscode.Uri.joinPath(workspaceRoot, node.file)

  // -- Open the document --------------------------------------------------
  let doc: vscode.TextDocument
  try {
    doc = await vscode.workspace.openTextDocument(fileUri)
  } catch {
    logWarn(`Navigator: file not found — ${node.file}`)
    return { status: "file-not-found", file: node.file }
  }

  // -- Try range-first navigation -----------------------------------------
  if (isRangeUsable(node.range, doc)) {
    const vsRange = toVscodeRange(node.range!)
    const editor = await vscode.window.showTextDocument(doc, {
      selection: vsRange,
      preserveFocus: displayOpts?.preserveFocus ?? false,
      viewColumn: displayOpts?.viewColumn,
    })
    editor.revealRange(vsRange, vscode.TextEditorRevealType.InCenterIfOutsideViewport)

    logInfo(`Navigator: opened "${node.file}" at range ${formatRange(node.range!)}`)
    return { status: "ok", method: "range" }
  }

  // -- Try symbol fallback ------------------------------------------------
  if (node.symbol) {
    logInfo(`Navigator: range stale for "${node.id}", trying symbol lookup`)
    const symbolRange = await lookupSymbol(fileUri, node.symbol)

    if (symbolRange) {
      const editor = await vscode.window.showTextDocument(doc, {
        selection: symbolRange,
        preserveFocus: displayOpts?.preserveFocus ?? false,
        viewColumn: displayOpts?.viewColumn,
      })
      editor.revealRange(symbolRange, vscode.TextEditorRevealType.InCenterIfOutsideViewport)

      logInfo(
        `Navigator: opened "${node.file}" via symbol "${node.symbol.name}" ` +
          `at L${symbolRange.start.line + 1}`,
      )
      return { status: "ok", method: "symbol" }
    }

    logWarn(
      `Navigator: symbol "${node.symbol.name}" not found in "${node.file}"`,
    )
    return { status: "symbol-not-found", symbol: node.symbol }
  }

  // -- Fallback: open file at the top -------------------------------------
  logInfo(`Navigator: opening "${node.file}" at top (no usable range or symbol)`)
  const topRange = new vscode.Range(0, 0, 0, 0)
  await vscode.window.showTextDocument(doc, {
    selection: topRange,
    preserveFocus: displayOpts?.preserveFocus ?? false,
    viewColumn: displayOpts?.viewColumn,
  })

  return { status: "ok", method: "fallback" }
}

/**
 * Navigate to a resolved target (from target selection helpers).
 *
 * This is used by both `navigateToNode` (for node.targets) and external
 * callers that have already computed a ResolvedTarget (e.g. Next/Prev).
 */
export async function navigateToResolvedTarget(
  target: ResolvedTarget,
  workspaceRoot: vscode.Uri,
  displayOpts?: NavigationDisplayOptions,
): Promise<NavigationResult> {
  const fileUri = vscode.Uri.joinPath(workspaceRoot, target.file)

  let doc: vscode.TextDocument
  try {
    doc = await vscode.workspace.openTextDocument(fileUri)
  } catch {
    logWarn(`Navigator: target file not found — ${target.file}`)
    return { status: "file-not-found", file: target.file }
  }

  if (isRangeUsable(target.range, doc)) {
    const vsRange = toVscodeRange(target.range)
    const editor = await vscode.window.showTextDocument(doc, {
      selection: vsRange,
      preserveFocus: displayOpts?.preserveFocus ?? false,
      viewColumn: displayOpts?.viewColumn,
    })
    editor.revealRange(vsRange, vscode.TextEditorRevealType.InCenterIfOutsideViewport)

    logInfo(
      `Navigator: opened "${target.file}" via ${target.source}` +
        (target.targetType ? ` (${target.targetType})` : "") +
        ` at range ${formatRange(target.range)}`,
    )
    return { status: "ok", method: "target" }
  }

  // Range not usable — open at top
  logInfo(`Navigator: opening "${target.file}" at top (target range not usable)`)
  const topRange = new vscode.Range(0, 0, 0, 0)
  await vscode.window.showTextDocument(doc, {
    selection: topRange,
    preserveFocus: displayOpts?.preserveFocus ?? false,
    viewColumn: displayOpts?.viewColumn,
  })

  return { status: "ok", method: "fallback" }
}

// ---- Formatting helpers ---------------------------------------------------

/** Format a Range for logging: "L1:0–L5:10" (1-based lines). */
function formatRange(range: Range): string {
  return (
    `L${range.start.line + 1}:${range.start.character}–` +
    `L${range.end.line + 1}:${range.end.character}`
  )
}
