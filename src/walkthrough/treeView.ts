// ---------------------------------------------------------------------------
// WalkthroughTreeView – TreeDataProvider for the Activity Bar "Walkthroughs"
// view.
//
// Displays a three-level hierarchy:
//   Walkthrough (root) → Step → Node
//
// Clicking a node item triggers `crumbpath.revealNode` which uses the
// Navigator to open the file and reveal the target range.
//
// Task 3 – Tree View
// Spec: docs/walkthrough-extension/extension-architecture.md#L54
//       docs/walkthrough-extension/overview.md#L30
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import type { WalkthroughStore, StoredWalkthrough } from "./store.js"
import type { WalkthroughStep, WalkthroughNode } from "./types.js"
import { logInfo } from "../log.js"

// ---------------------------------------------------------------------------
// Tree item context value constants
// ---------------------------------------------------------------------------

/** Context value used to identify item types in `when` clauses. */
export const CONTEXT_WALKTHROUGH = "crumbpath.walkthrough"
export const CONTEXT_WALKTHROUGH_DRAFT = "crumbpath.walkthrough.draft"
export const CONTEXT_STEP = "crumbpath.step"
export const CONTEXT_NODE = "crumbpath.node"
export const CONTEXT_GENERATING = "crumbpath.generating"
export const CONTEXT_GENERATE_ERROR = "crumbpath.generateError"

// ---------------------------------------------------------------------------
// Generation state – drives the ephemeral in-progress / error tree items
// ---------------------------------------------------------------------------

export type GenerationState =
  | { status: "idle" }
  | { status: "generating"; walkthroughName: string }
  | { status: "error"; walkthroughName: string; message: string }

// ---------------------------------------------------------------------------
// Tree item types (discriminated by `contextValue`)
// ---------------------------------------------------------------------------

/** Payload attached to a node-level tree item for the revealNode command. */
export interface RevealNodePayload {
  walkthroughName: string
  nodeId: string
  node: WalkthroughNode
}

// ---------------------------------------------------------------------------
// WalkthroughTreeItem
// ---------------------------------------------------------------------------

/**
 * Custom TreeItem subclass that carries metadata about the walkthrough
 * hierarchy level so the provider can resolve children correctly.
 */
export class WalkthroughTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly contextValue: string,
    /** Internal metadata for child resolution. */
    public readonly meta:
      | { kind: "walkthrough"; stored: StoredWalkthrough }
      | { kind: "step"; stored: StoredWalkthrough; step: WalkthroughStep }
      | { kind: "node"; stored: StoredWalkthrough; node: WalkthroughNode }
      | { kind: "generating"; walkthroughName: string }
      | { kind: "error"; walkthroughName: string; message: string },
  ) {
    super(label, collapsibleState)

    // Set icons based on level
    switch (meta.kind) {
      case "walkthrough":
        this.iconPath = new vscode.ThemeIcon("book")
        this.description = meta.stored.source === "draft" ? "(draft)" : undefined
        break
      case "step":
        this.iconPath = new vscode.ThemeIcon("list-ordered")
        this.description = `${meta.step.nodeIds.length} node(s)`
        break
      case "node": {
        this.iconPath = nodeKindIcon(meta.node.kind)
        this.description = meta.node.file ?? ""
        // Clicking a node triggers navigation
        this.command = {
          command: "crumbpath.revealNode",
          title: "Reveal Node",
          arguments: [
            {
              walkthroughName: meta.stored.name,
              nodeId: meta.node.id,
              node: meta.node,
            } satisfies RevealNodePayload,
          ],
        }
        break
      }
      case "generating":
        // Use the spinning loading icon (VS Code animates "loading~spin")
        this.iconPath = new vscode.ThemeIcon("loading~spin")
        this.description = "Generating…"
        break
      case "error":
        this.iconPath = new vscode.ThemeIcon("error")
        this.description = meta.message
        break
    }
  }
}

// ---------------------------------------------------------------------------
// Icon helper
// ---------------------------------------------------------------------------

/** Map a node kind to a ThemeIcon. */
function nodeKindIcon(kind: string): vscode.ThemeIcon {
  switch (kind) {
    case "function":
      return new vscode.ThemeIcon("symbol-function")
    case "component":
      return new vscode.ThemeIcon("symbol-class")
    case "route":
      return new vscode.ThemeIcon("globe")
    case "handler":
      return new vscode.ThemeIcon("zap")
    case "query":
      return new vscode.ThemeIcon("database")
    case "table":
      return new vscode.ThemeIcon("table")
    case "job":
      return new vscode.ThemeIcon("clock")
    case "topic":
      return new vscode.ThemeIcon("comment-discussion")
    default:
      return new vscode.ThemeIcon("symbol-misc")
  }
}

// ---------------------------------------------------------------------------
// WalkthroughTreeProvider
// ---------------------------------------------------------------------------

/**
 * TreeDataProvider that loads walkthroughs from a WalkthroughStore and
 * presents them as a three-level tree:
 *
 *   walkthrough.name
 *     ├─ step.title
 *     │   ├─ node.label
 *     │   └─ node.label
 *     └─ step.title
 *         └─ node.label
 */
export class WalkthroughTreeProvider
  implements vscode.TreeDataProvider<WalkthroughTreeItem>
{
  // --- Change event -------------------------------------------------------
  private _onDidChangeTreeData = new vscode.EventEmitter<
    WalkthroughTreeItem | undefined | null | void
  >()
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event

  /** Cached walkthroughs loaded from the store. */
  private _walkthroughs: StoredWalkthrough[] = []

  /** Subscription to store changes for auto-refresh. */
  private _storeListener: vscode.Disposable | undefined

  /** Ephemeral generation state shown at the top of the tree. */
  private _generationState: GenerationState = { status: "idle" }

  /** Timer to auto-clear error state after a brief display. */
  private _errorClearTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly _store: WalkthroughStore) {
    // Listen for store changes and auto-refresh
    this._storeListener = this._store.onDidChange(() => {
      this.refresh()
    })
  }

  // --- Public API ---------------------------------------------------------

  /** Force a reload of all walkthroughs and refresh the tree. */
  async refresh(): Promise<void> {
    logInfo("WalkthroughTreeView: refreshing walkthroughs")
    this._walkthroughs = await this._store.loadAll()
    this._onDidChangeTreeData.fire()
  }

  /**
   * Show a "Generating…" in-progress item at the top of the tree.
   * Called when walkthrough generation starts.
   */
  setGenerating(walkthroughName: string): void {
    this._clearErrorTimer()
    this._generationState = { status: "generating", walkthroughName }
    logInfo(`WalkthroughTreeView: generation started for "${walkthroughName}"`)
    this._onDidChangeTreeData.fire()
  }

  /**
   * Clear the generation state. Called on successful completion;
   * the subsequent `refresh()` will show the new walkthrough.
   */
  clearGenerating(): void {
    this._clearErrorTimer()
    this._generationState = { status: "idle" }
    this._onDidChangeTreeData.fire()
  }

  /**
   * Show a brief error state in the tree. Auto-clears after a few seconds.
   */
  setGenerateError(walkthroughName: string, message: string): void {
    this._clearErrorTimer()
    this._generationState = { status: "error", walkthroughName, message }
    logInfo(`WalkthroughTreeView: generation error for "${walkthroughName}": ${message}`)
    this._onDidChangeTreeData.fire()

    // Auto-clear error after 8 seconds so the tree doesn't stay stale
    this._errorClearTimer = setTimeout(() => {
      if (this._generationState.status === "error") {
        this._generationState = { status: "idle" }
        this._onDidChangeTreeData.fire()
      }
    }, 8_000)
  }

  /** Current generation state (exposed for tests and external queries). */
  get generationState(): GenerationState {
    return this._generationState
  }

  dispose(): void {
    this._clearErrorTimer()
    this._storeListener?.dispose()
    this._onDidChangeTreeData.dispose()
  }

  // --- TreeDataProvider implementation ------------------------------------

  getTreeItem(element: WalkthroughTreeItem): vscode.TreeItem {
    return element
  }

  async getChildren(
    element?: WalkthroughTreeItem,
  ): Promise<WalkthroughTreeItem[]> {
    // Root level: list walkthroughs
    if (!element) {
      return this._getRootItems()
    }

    // Walkthrough level: list steps
    if (element.meta.kind === "walkthrough") {
      return this._getStepItems(element.meta.stored)
    }

    // Step level: list nodes
    if (element.meta.kind === "step") {
      return this._getNodeItems(element.meta.stored, element.meta.step)
    }

    // Node level: leaf — no children
    return []
  }

  // --- Private helpers ----------------------------------------------------

  /** Cancel any pending error auto-clear timer. */
  private _clearErrorTimer(): void {
    if (this._errorClearTimer !== undefined) {
      clearTimeout(this._errorClearTimer)
      this._errorClearTimer = undefined
    }
  }

  /** Ensure walkthroughs are loaded, then return root items. */
  private async _getRootItems(): Promise<WalkthroughTreeItem[]> {
    if (this._walkthroughs.length === 0) {
      this._walkthroughs = await this._store.loadAll()
    }

    const items: WalkthroughTreeItem[] = []

    // Prepend ephemeral generating/error item when active
    if (this._generationState.status === "generating") {
      items.push(
        new WalkthroughTreeItem(
          this._generationState.walkthroughName,
          vscode.TreeItemCollapsibleState.None,
          CONTEXT_GENERATING,
          { kind: "generating", walkthroughName: this._generationState.walkthroughName },
        ),
      )
    } else if (this._generationState.status === "error") {
      items.push(
        new WalkthroughTreeItem(
          this._generationState.walkthroughName,
          vscode.TreeItemCollapsibleState.None,
          CONTEXT_GENERATE_ERROR,
          {
            kind: "error",
            walkthroughName: this._generationState.walkthroughName,
            message: this._generationState.message,
          },
        ),
      )
    }

    // Append real walkthrough items
    for (const stored of this._walkthroughs) {
      items.push(
        new WalkthroughTreeItem(
          stored.name,
          vscode.TreeItemCollapsibleState.Expanded,
          stored.source === "draft" ? CONTEXT_WALKTHROUGH_DRAFT : CONTEXT_WALKTHROUGH,
          { kind: "walkthrough", stored },
        ),
      )
    }

    return items
  }

  /** Return step items for a walkthrough. */
  private _getStepItems(stored: StoredWalkthrough): WalkthroughTreeItem[] {
    return stored.walkthrough.steps.map(
      (step) =>
        new WalkthroughTreeItem(
          step.title,
          vscode.TreeItemCollapsibleState.Collapsed,
          CONTEXT_STEP,
          { kind: "step", stored, step },
        ),
    )
  }

  /** Return node items for a step. */
  private _getNodeItems(
    stored: StoredWalkthrough,
    step: WalkthroughStep,
  ): WalkthroughTreeItem[] {
    const nodeMap = new Map(
      stored.walkthrough.nodes.map((n) => [n.id, n]),
    )

    return step.nodeIds
      .map((nodeId) => nodeMap.get(nodeId))
      .filter((n): n is WalkthroughNode => n !== undefined)
      .map(
        (node) =>
          new WalkthroughTreeItem(
            node.label,
            vscode.TreeItemCollapsibleState.None,
            CONTEXT_NODE,
            { kind: "node", stored, node },
          ),
      )
  }
}
