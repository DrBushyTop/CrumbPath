// ---------------------------------------------------------------------------
// Reanalysis signal – computes a deterministic recommendation for whether
// a walkthrough should be fully re-analysed.
//
// Plan §6 – Reanalysis Triggers
// Spec: docs/walkthrough-extension/extension-architecture.md#L110
//
// Triggers (all configurable, with sensible defaults):
//
//   1. Node drift ratio >= 30%
//      (changed + missing + moved + flow_changed) / total nodes
//
//   2. Broken edge – hybrid rule (small vs normal graph):
//      small:  totalEdges < 25  AND (brokenEdges >= 2 OR brokenEdgeRatio >= 50%)
//      normal: totalEdges >= 25 AND brokenEdges >= 5 AND brokenEdgeRatio >= 20%
//      Heuristic edges are excluded from broken-edge counts.
//
//   3. Critical break:
//      - any node tagged "entrypoint" or "db" is missing
//      - any broken edge touches a node tagged "entrypoint" or "db"
// ---------------------------------------------------------------------------

import type { DriftStatus, WalkthroughEdge, WalkthroughNode } from "./types.js"
import type { DriftReport } from "./drift.js"

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** The reasons why reanalysis was triggered. */
export type ReanalysisTrigger =
  | "node_drift_ratio"
  | "broken_edges"
  | "critical_break"

/** Result of the reanalysis computation. */
export interface ReanalysisSignal {
  /** Whether full re-analysis is recommended. */
  reanalysisNeeded: boolean
  /** Which trigger(s) fired (empty if reanalysisNeeded is false). */
  triggers: ReanalysisTrigger[]
  /** Detailed metrics for diagnostics. */
  metrics: ReanalysisMetrics
}

/** Numeric metrics used in the decision. */
export interface ReanalysisMetrics {
  totalNodes: number
  driftedNodes: number
  driftRatio: number

  totalEdges: number
  /** Non-heuristic edges only. */
  nonHeuristicEdges: number
  brokenEdges: number
  brokenEdgeRatio: number

  /** Node IDs tagged entrypoint/db that are missing. */
  criticalMissingNodes: string[]
  /** Edge descriptions touching entrypoint/db nodes that are broken. */
  criticalBrokenEdges: string[]
}

/** Configurable thresholds (all optional; defaults applied internally). */
export interface ReanalysisThresholds {
  /** Fraction of drifted nodes that triggers reanalysis (default 0.3 = 30%). */
  nodeDriftRatio?: number
  /** Threshold for "small graph" edge count (default 25). */
  smallGraphEdgeLimit?: number
  /** Min broken edges for small graph (default 2). */
  smallGraphMinBrokenEdges?: number
  /** Broken edge ratio for small graph (default 0.5 = 50%). */
  smallGraphBrokenEdgeRatio?: number
  /** Min broken edges for normal graph (default 5). */
  normalGraphMinBrokenEdges?: number
  /** Broken edge ratio for normal graph (default 0.2 = 20%). */
  normalGraphBrokenEdgeRatio?: number
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULT_THRESHOLDS: Required<ReanalysisThresholds> = {
  nodeDriftRatio: 0.3,
  smallGraphEdgeLimit: 25,
  smallGraphMinBrokenEdges: 2,
  smallGraphBrokenEdgeRatio: 0.5,
  normalGraphMinBrokenEdges: 5,
  normalGraphBrokenEdgeRatio: 0.2,
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Statuses that count as "drifted" for the node-drift-ratio trigger. */
const DRIFTED_STATUSES: ReadonlySet<DriftStatus> = new Set([
  "changed",
  "missing",
  "moved",
  "flow_changed",
])

/** Tags that mark a node as "critical". */
const CRITICAL_TAGS: ReadonlySet<string> = new Set(["entrypoint", "db"])

/** Check whether a node carries a critical tag. */
function isCriticalNode(node: WalkthroughNode): boolean {
  return node.tags?.some((t) => CRITICAL_TAGS.has(t)) ?? false
}

/** Check whether an edge is heuristic-only (should be excluded from broken-edge counts). */
export function isHeuristicEdge(edge: WalkthroughEdge): boolean {
  if (!edge.evidence) return false
  // An edge is heuristic-only if it has a heuristic field and no other evidence
  return (
    edge.evidence.heuristic !== undefined &&
    edge.evidence.callsite === undefined &&
    edge.evidence.symbolResolution === undefined
  )
}

/**
 * Determine whether an edge is "broken" based on node drift statuses.
 *
 * An edge is broken if either endpoint is `missing`, `moved`, or `changed`.
 * We also consider `flow_changed` as broken since the control-flow
 * relationship may no longer hold.
 */
function isEdgeBroken(
  edge: WalkthroughEdge,
  nodeStatuses: Map<string, DriftStatus>,
): boolean {
  const fromStatus = nodeStatuses.get(edge.from)
  const toStatus = nodeStatuses.get(edge.to)

  const brokenStatuses: ReadonlySet<DriftStatus> = new Set([
    "missing",
    "moved",
    "changed",
    "flow_changed",
  ])

  return (
    (fromStatus !== undefined && brokenStatuses.has(fromStatus)) ||
    (toStatus !== undefined && brokenStatuses.has(toStatus))
  )
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Input for the reanalysis computation.
 */
export interface ReanalysisInput {
  /** Drift report from `computeNodeDrift`. */
  nodeStatuses: DriftReport
  /** All edges in the walkthrough. */
  edges: WalkthroughEdge[]
  /** All nodes in the walkthrough (needed for tag checks). */
  nodes: WalkthroughNode[]
}

/**
 * Compute a deterministic reanalysis signal.
 *
 * @param input       – Node statuses, edges, and nodes.
 * @param thresholds  – Optional overrides for default trigger thresholds.
 * @returns A signal indicating whether reanalysis is recommended and why.
 */
export function computeReanalysisSignal(
  input: ReanalysisInput,
  thresholds?: ReanalysisThresholds,
): ReanalysisSignal {
  const t = { ...DEFAULT_THRESHOLDS, ...thresholds }
  const { nodeStatuses, edges, nodes } = input

  // --- Extract a plain status map for edge-broken checks ---
  const statusMap = new Map<string, DriftStatus>()
  for (const [nodeId, result] of nodeStatuses) {
    statusMap.set(nodeId, result.status)
  }

  // --- Build a node lookup by ID ---
  const nodeById = new Map<string, WalkthroughNode>()
  for (const node of nodes) {
    nodeById.set(node.id, node)
  }

  // ===== Trigger 1: Node drift ratio =====
  const totalNodes = nodeStatuses.size
  let driftedNodes = 0
  for (const [, result] of nodeStatuses) {
    if (DRIFTED_STATUSES.has(result.status)) {
      driftedNodes++
    }
  }
  const driftRatio = totalNodes > 0 ? driftedNodes / totalNodes : 0
  const nodeDriftTriggered = driftRatio >= t.nodeDriftRatio

  // ===== Trigger 2: Broken edges (hybrid rule) =====
  // Separate heuristic from non-heuristic edges
  const nonHeuristicEdges = edges.filter((e) => !isHeuristicEdge(e))
  const totalNonHeuristic = nonHeuristicEdges.length
  let brokenEdgeCount = 0
  for (const edge of nonHeuristicEdges) {
    if (isEdgeBroken(edge, statusMap)) {
      brokenEdgeCount++
    }
  }
  const brokenEdgeRatio =
    totalNonHeuristic > 0 ? brokenEdgeCount / totalNonHeuristic : 0

  let brokenEdgesTriggered = false
  if (totalNonHeuristic < t.smallGraphEdgeLimit) {
    // Small graph rule
    brokenEdgesTriggered =
      brokenEdgeCount >= t.smallGraphMinBrokenEdges ||
      brokenEdgeRatio >= t.smallGraphBrokenEdgeRatio
  } else {
    // Normal graph rule
    brokenEdgesTriggered =
      brokenEdgeCount >= t.normalGraphMinBrokenEdges &&
      brokenEdgeRatio >= t.normalGraphBrokenEdgeRatio
  }

  // ===== Trigger 3: Critical break =====
  const criticalMissingNodes: string[] = []
  for (const [nodeId, result] of nodeStatuses) {
    const node = nodeById.get(nodeId)
    if (node && isCriticalNode(node) && result.status === "missing") {
      criticalMissingNodes.push(nodeId)
    }
  }

  const criticalBrokenEdges: string[] = []
  for (const edge of nonHeuristicEdges) {
    if (!isEdgeBroken(edge, statusMap)) continue
    const fromNode = nodeById.get(edge.from)
    const toNode = nodeById.get(edge.to)
    if ((fromNode && isCriticalNode(fromNode)) || (toNode && isCriticalNode(toNode))) {
      criticalBrokenEdges.push(`${edge.from} → ${edge.to} (${edge.type})`)
    }
  }

  const criticalBreakTriggered =
    criticalMissingNodes.length > 0 || criticalBrokenEdges.length > 0

  // ===== Assemble result =====
  const triggers: ReanalysisTrigger[] = []
  if (nodeDriftTriggered) triggers.push("node_drift_ratio")
  if (brokenEdgesTriggered) triggers.push("broken_edges")
  if (criticalBreakTriggered) triggers.push("critical_break")

  return {
    reanalysisNeeded: triggers.length > 0,
    triggers,
    metrics: {
      totalNodes,
      driftedNodes,
      driftRatio,
      totalEdges: edges.length,
      nonHeuristicEdges: totalNonHeuristic,
      brokenEdges: brokenEdgeCount,
      brokenEdgeRatio,
      criticalMissingNodes,
      criticalBrokenEdges,
    },
  }
}
