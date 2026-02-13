// ---------------------------------------------------------------------------
// Guidance Controller — single source of truth for in-editor guidance state.
//
// Owns: activeWalkthroughId, activeStepId, focusNodeId, focusTarget.
// Consumers: tree view, webview, graph, editor decorations, hover, CodeLens.
//
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L20
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import type { Walkthrough, WalkthroughStep, WalkthroughNode, DriftStatus } from "../walkthrough/types.js"
import type { ResolvedTarget, IndexedTarget } from "../navigator/targets.js"
import { computeAllFocusTargets, computeNodeNavigationOrder, selectNodePrimaryTarget } from "../navigator/targets.js"
import type { DriftReport } from "../walkthrough/drift.js"
import { logInfo, logWarn } from "../log.js"

// ---------------------------------------------------------------------------
// State shape
// ---------------------------------------------------------------------------

/** Immutable snapshot of the current guidance state. */
export interface GuidanceState {
  /** ID of the active walkthrough (display name). */
  activeWalkthroughId: string | undefined
  /** The active walkthrough data (full parsed JSON). */
  walkthrough: Walkthrough | undefined
  /** The active step ID. */
  activeStepId: string | undefined
  /** Index of the active step (0-based). */
  activeStepIndex: number
  /** Currently focused node ID within the step. */
  focusNodeId: string | undefined
  /** Resolved navigation target for the focused node. */
  focusTarget: ResolvedTarget | undefined
  /** Drift report for the active walkthrough. */
  driftReport: DriftReport | undefined
}

// ---------------------------------------------------------------------------
// GuidanceController
// ---------------------------------------------------------------------------

/**
 * Single source of truth for editor guidance state.
 *
 * All surfaces (tree, webview, decorations, hover, CodeLens) observe
 * this controller's `onDidChange` event and render accordingly.
 */
export class GuidanceController implements vscode.Disposable {
  private _state: GuidanceState = {
    activeWalkthroughId: undefined,
    walkthrough: undefined,
    activeStepId: undefined,
    activeStepIndex: 0,
    focusNodeId: undefined,
    focusTarget: undefined,
    driftReport: undefined,
  }

  /** Cached ordered focus targets for the active walkthrough. */
  private _focusTargets: IndexedTarget[] = []
  /** Cursor position within _focusTargets. */
  private _focusCursor = 0

  /** Deterministic ordered list of unique nodeIds for node-level navigation. */
  private _nodeNavOrder: string[] = []
  /** Cursor position within _nodeNavOrder (for Next/Prev). */
  private _nodeNavCursor = 0

  private _onDidChange = new vscode.EventEmitter<GuidanceState>()
  readonly onDidChange: vscode.Event<GuidanceState> = this._onDidChange.event

  // ---- Public read-only accessors -----------------------------------------

  get state(): Readonly<GuidanceState> {
    return this._state
  }

  get focusTargets(): ReadonlyArray<IndexedTarget> {
    return this._focusTargets
  }

  get focusCursor(): number {
    return this._focusCursor
  }

  /** Ordered list of unique node IDs for node-level Next/Prev navigation. */
  get nodeNavOrder(): ReadonlyArray<string> {
    return this._nodeNavOrder
  }

  /** Current position within the node navigation order. */
  get nodeNavCursor(): number {
    return this._nodeNavCursor
  }

  // ---- Walkthrough lifecycle ----------------------------------------------

  /**
   * Activate a walkthrough (e.g. user selected from QuickPick or tree).
   * Sets the walkthrough, navigates to step 0, and fires change.
   */
  setWalkthrough(
    id: string,
    walkthrough: Walkthrough,
    drift?: DriftReport,
  ): void {
    this._state = {
      ...this._state,
      activeWalkthroughId: id,
      walkthrough,
      driftReport: drift,
    }
    this._recomputeFocusTargets()

    // Activate the first step
    if (walkthrough.steps.length > 0) {
      this._activateStep(0)
    } else {
      this._state = {
        ...this._state,
        activeStepId: undefined,
        activeStepIndex: 0,
        focusNodeId: undefined,
        focusTarget: undefined,
      }
      this._fire()
    }
  }

  /** Clear all guidance state (e.g. when deactivating). */
  clear(): void {
    this._state = {
      activeWalkthroughId: undefined,
      walkthrough: undefined,
      activeStepId: undefined,
      activeStepIndex: 0,
      focusNodeId: undefined,
      focusTarget: undefined,
      driftReport: undefined,
    }
    this._focusTargets = []
    this._focusCursor = 0
    this._nodeNavOrder = []
    this._nodeNavCursor = 0
    this._fire()
  }

  // ---- Step navigation ----------------------------------------------------

  /** Set the active step by index. Updates focus to the step's primary target. */
  setStepIndex(index: number): void {
    this._activateStep(index)
  }

  // ---- Node focus ---------------------------------------------------------

  /**
   * Focus a specific node within the current walkthrough.
   * Called by: tree click, webview node click, graph node click.
   */
  setFocusNode(
    nodeId: string,
    preferType?: "definition" | "callsite" | "related",
  ): void {
    const wt = this._state.walkthrough
    if (!wt) return

    const node = wt.nodes.find((n) => n.id === nodeId)
    if (!node) {
      logWarn(`GuidanceController: node "${nodeId}" not found in walkthrough`)
      return
    }

    const target = selectNodePrimaryTarget(node, preferType)

    // Determine which step this node belongs to (pick the first step containing it)
    const stepIdx = wt.steps.findIndex((s) => s.nodeIds.includes(nodeId))

    this._state = {
      ...this._state,
      focusNodeId: nodeId,
      focusTarget: target,
      // If the node belongs to a step, also update active step
      ...(stepIdx >= 0
        ? {
            activeStepIndex: stepIdx,
            activeStepId: wt.steps[stepIdx].id,
          }
        : {}),
    }

    // Sync focus cursor to this target
    this._syncCursorToNode(nodeId)
    this._fire()
  }

  // ---- Next / Prev (node-level) --------------------------------------------

  /**
   * Advance the focus to the next/previous **node** in the navigation order.
   *
   * Navigation is at the node level (e.g. 1/7 → 2/7), not at the sub-target
   * level.  The node order is derived from step ordering via
   * `computeNodeNavigationOrder()`.  Wraps around at boundaries.
   *
   * Returns the resolved target for the new focus node, or undefined if no
   * nodes exist.
   */
  advance(direction: "next" | "prev"): ResolvedTarget | undefined {
    if (this._nodeNavOrder.length === 0) return undefined

    const wt = this._state.walkthrough
    if (!wt) return undefined

    if (direction === "next") {
      this._nodeNavCursor =
        (this._nodeNavCursor + 1) % this._nodeNavOrder.length
    } else {
      this._nodeNavCursor =
        (this._nodeNavCursor - 1 + this._nodeNavOrder.length) %
        this._nodeNavOrder.length
    }

    const nodeId = this._nodeNavOrder[this._nodeNavCursor]
    const node = wt.nodes.find((n) => n.id === nodeId)
    const target = node ? selectNodePrimaryTarget(node) : undefined

    // Determine the step this node belongs to (first step containing it)
    const stepIdx = wt.steps.findIndex((s) => s.nodeIds.includes(nodeId))

    this._state = {
      ...this._state,
      focusNodeId: nodeId,
      focusTarget: target,
      ...(stepIdx >= 0
        ? {
            activeStepIndex: stepIdx,
            activeStepId: wt.steps[stepIdx].id,
          }
        : {}),
    }

    // Sync the legacy focus cursor to this node
    this._syncCursorToNode(nodeId)

    logInfo(
      `GuidanceController: ${direction} nodeNav=${this._nodeNavCursor}/${this._nodeNavOrder.length} ` +
        `step=${stepIdx} node="${nodeId}"`,
    )
    this._fire()
    return target
  }

  // ---- Drift query --------------------------------------------------------

  /** Get drift status for a specific node. */
  getNodeDrift(nodeId: string): DriftStatus | undefined {
    return this._state.driftReport?.get(nodeId)?.status
  }

  // ---- Helpers ------------------------------------------------------------

  /** Get the active step object. */
  getActiveStep(): WalkthroughStep | undefined {
    const wt = this._state.walkthrough
    if (!wt) return undefined
    return wt.steps[this._state.activeStepIndex]
  }

  /** Get total step count. */
  getTotalSteps(): number {
    return this._state.walkthrough?.steps.length ?? 0
  }

  /** Get a node by ID from the active walkthrough. */
  getNode(nodeId: string): WalkthroughNode | undefined {
    return this._state.walkthrough?.nodes.find((n) => n.id === nodeId)
  }

  // ---- Dispose ------------------------------------------------------------

  dispose(): void {
    this._onDidChange.dispose()
  }

  // ---- Private ------------------------------------------------------------

  private _activateStep(index: number): void {
    const wt = this._state.walkthrough
    if (!wt) return

    const step = wt.steps[index]
    if (!step) return

    // Find the first focus target for this step
    const stepStart = this._focusTargets.findIndex(
      (ft) => ft.stepIndex === index,
    )
    const entry =
      stepStart >= 0 ? this._focusTargets[stepStart] : undefined

    this._state = {
      ...this._state,
      activeStepIndex: index,
      activeStepId: step.id,
      focusNodeId: entry?.target.nodeId ?? step.focus?.primaryNodeId ?? step.nodeIds[0],
      focusTarget: entry?.target,
    }

    if (stepStart >= 0) {
      this._focusCursor = stepStart
    }

    // Sync node navigation cursor to the focus node
    if (this._state.focusNodeId) {
      const navIdx = this._nodeNavOrder.indexOf(this._state.focusNodeId)
      if (navIdx >= 0) {
        this._nodeNavCursor = navIdx
      }
    }

    this._fire()
  }

  private _recomputeFocusTargets(): void {
    const wt = this._state.walkthrough
    if (!wt) {
      this._focusTargets = []
      this._focusCursor = 0
      this._nodeNavOrder = []
      this._nodeNavCursor = 0
      return
    }
    this._focusTargets = computeAllFocusTargets(wt.steps, wt.nodes)
    this._focusCursor = 0
    this._nodeNavOrder = computeNodeNavigationOrder(wt.steps)
    this._nodeNavCursor = 0
  }

  private _syncCursorToNode(nodeId: string): void {
    const idx = this._focusTargets.findIndex(
      (ft) => ft.target.nodeId === nodeId,
    )
    if (idx >= 0) {
      this._focusCursor = idx
    }

    const navIdx = this._nodeNavOrder.indexOf(nodeId)
    if (navIdx >= 0) {
      this._nodeNavCursor = navIdx
    }
  }

  private _fire(): void {
    this._onDidChange.fire(this._state)
  }
}
