// ---------------------------------------------------------------------------
// Target selection helpers – compute deterministic navigation targets from
// walkthrough nodes, edges, and steps.
//
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L36
//       docs/walkthrough-extension/editor-guidance-ux.md#L48
//
// Pure functions; no VS Code API dependency.
// ---------------------------------------------------------------------------

import type {
  WalkthroughNode,
  WalkthroughNodeTarget,
  WalkthroughEdge,
  WalkthroughStep,
  Range,
} from "../walkthrough/types.js"

// ---- Types ----------------------------------------------------------------

/** A resolved navigation target ready for the navigator. */
export interface ResolvedTarget {
  /** Which node this target comes from. */
  nodeId: string
  /** File path (repo-relative). */
  file: string
  /** Range within the file. */
  range: Range
  /** How this target was derived. */
  source: "target" | "node-fallback"
  /** Original target type when source === "target". */
  targetType?: "definition" | "callsite" | "related"
  /** Edge ID when the target is a callsite linked to a specific edge. */
  edgeId?: string
}

// ---- Priority ordering for target types -----------------------------------

const TARGET_TYPE_PRIORITY: Record<string, number> = {
  definition: 0,
  callsite: 1,
  related: 2,
}

/**
 * Compare two target types for sorting.
 * Lower priority number = preferred.
 */
function targetTypePriority(type: string): number {
  return TARGET_TYPE_PRIORITY[type] ?? 99
}

// ---- Node target selection ------------------------------------------------

/**
 * Select the primary navigation target for a node (node-focus context).
 *
 * Priority when `node.targets` is present:
 *   1. `definition` targets (first one)
 *   2. `callsite` targets (first one)
 *   3. `related` targets (first one)
 *
 * When `preferType` is given, that type is tried first; then the standard
 * priority order applies as fallback.
 *
 * When `node.targets` is absent, falls back to `node.file` + `node.range`.
 *
 * Spec: docs/walkthrough-extension/editor-guidance-ux.md#L48
 */
export function selectNodePrimaryTarget(
  node: WalkthroughNode,
  preferType?: "definition" | "callsite" | "related",
): ResolvedTarget | undefined {
  // Prefer targets array when present
  if (node.targets && node.targets.length > 0) {
    // If caller specifies a preference, try that first
    if (preferType) {
      const preferred = node.targets.find((t) => t.type === preferType)
      if (preferred) {
        return resolvedFromTarget(node.id, preferred)
      }
    }

    // Standard priority: definition > callsite > related
    const sorted = [...node.targets].sort(
      (a, b) => targetTypePriority(a.type) - targetTypePriority(b.type),
    )
    return resolvedFromTarget(node.id, sorted[0])
  }

  // Fallback: node.file + node.range
  if (node.file && node.range) {
    return {
      nodeId: node.id,
      file: node.file,
      range: node.range,
      source: "node-fallback",
    }
  }

  return undefined
}

/**
 * Select the best callsite target for an edge navigation context.
 *
 * Strategy:
 *   1. If the "from" node has `targets` with a callsite whose `edgeId`
 *      matches the edge's `id`, use that.
 *   2. Otherwise, if the edge has `evidence.callsite`, use that.
 *   3. Otherwise, pick the first callsite target from the "from" node.
 *   4. Fallback: use the "to" node's primary target.
 *
 * Spec: docs/walkthrough-extension/editor-guidance-ux.md#L40
 */
export function selectEdgeCallsiteTarget(
  edge: WalkthroughEdge,
  nodes: WalkthroughNode[],
): ResolvedTarget | undefined {
  const fromNode = nodes.find((n) => n.id === edge.from)
  const toNode = nodes.find((n) => n.id === edge.to)

  // 1. Check "from" node targets for a callsite matching this edge
  if (edge.id && fromNode?.targets) {
    const matched = fromNode.targets.find(
      (t) => t.type === "callsite" && "edgeId" in t && t.edgeId === edge.id,
    )
    if (matched) {
      return resolvedFromTarget(fromNode.id, matched)
    }
  }

  // 2. Edge evidence.callsite
  if (edge.evidence?.callsite) {
    const cs = edge.evidence.callsite
    return {
      nodeId: edge.from,
      file: cs.file,
      range: cs.range,
      source: "target",
      targetType: "callsite",
    }
  }

  // 3. First callsite target from "from" node
  if (fromNode?.targets) {
    const firstCallsite = fromNode.targets.find((t) => t.type === "callsite")
    if (firstCallsite) {
      return resolvedFromTarget(fromNode.id, firstCallsite)
    }
  }

  // 4. Fallback: "to" node primary target
  if (toNode) {
    return selectNodePrimaryTarget(toNode)
  }

  return undefined
}

// ---- Step focus ordering --------------------------------------------------

/**
 * Compute the deterministic ordered list of focus targets for a step.
 *
 * Order:
 *   1. Step focus target (`step.focus.primaryNodeId`, respecting `focus.mode`)
 *   2. Each substep in order, using its `preferTargetType` if provided
 *   3. Fallback: `step.nodeIds` in order, each using its primary target
 *      (skip duplicates already added in earlier phases)
 *
 * Spec: docs/walkthrough-extension/editor-guidance-ux.md#L36
 */
export function computeStepFocusTargets(
  step: WalkthroughStep,
  nodes: WalkthroughNode[],
): ResolvedTarget[] {
  const targets: ResolvedTarget[] = []
  const seenNodeIds = new Set<string>()

  // Phase 1: step.focus.primaryNodeId
  if (step.focus?.primaryNodeId) {
    const focusNode = nodes.find((n) => n.id === step.focus!.primaryNodeId)
    if (focusNode) {
      const preferType = focusModeToPreferType(step.focus.mode)
      const target = selectNodePrimaryTarget(focusNode, preferType)
      if (target) {
        targets.push(target)
        seenNodeIds.add(focusNode.id)
      }
    }
  }

  // Phase 2: substeps in order
  if (step.substeps) {
    for (const substep of step.substeps) {
      if (seenNodeIds.has(substep.nodeId)) continue

      const node = nodes.find((n) => n.id === substep.nodeId)
      if (!node) continue

      const target = selectNodePrimaryTarget(node, substep.preferTargetType)
      if (target) {
        targets.push(target)
        seenNodeIds.add(substep.nodeId)
      }
    }
  }

  // Phase 3: remaining nodeIds in order
  for (const nodeId of step.nodeIds) {
    if (seenNodeIds.has(nodeId)) continue

    const node = nodes.find((n) => n.id === nodeId)
    if (!node) continue

    const target = selectNodePrimaryTarget(node)
    if (target) {
      targets.push(target)
      seenNodeIds.add(nodeId)
    }
  }

  return targets
}

/**
 * Compute the full ordered list of focus targets across all steps in a
 * walkthrough. Each step's targets are computed via `computeStepFocusTargets`
 * and concatenated in step order.
 *
 * Returns an array of `{ stepIndex, targetIndex, target }` triples so the
 * caller can map back to step context.
 */
export interface IndexedTarget {
  stepIndex: number
  targetIndex: number
  target: ResolvedTarget
}

export function computeAllFocusTargets(
  steps: WalkthroughStep[],
  nodes: WalkthroughNode[],
): IndexedTarget[] {
  const result: IndexedTarget[] = []

  for (let si = 0; si < steps.length; si++) {
    const stepTargets = computeStepFocusTargets(steps[si], nodes)
    for (let ti = 0; ti < stepTargets.length; ti++) {
      result.push({ stepIndex: si, targetIndex: ti, target: stepTargets[ti] })
    }
  }

  return result
}

// ---- Node-level navigation order ------------------------------------------

/**
 * Compute a deterministic ordered list of unique node IDs for node-level
 * navigation (Next/Prev).
 *
 * The order is derived from the walkthrough steps:
 *   1. Iterate steps in order.
 *   2. For each step, collect nodeIds in the step's focus ordering:
 *      - focus.primaryNodeId first
 *      - then substep nodeIds in order
 *      - then remaining step.nodeIds in order
 *   3. Deduplicate globally: only the first occurrence of a nodeId is kept.
 *
 * This gives a stable, user-visible ordering that matches the walkthrough
 * narration without sub-target granularity.
 */
export function computeNodeNavigationOrder(
  steps: WalkthroughStep[],
): string[] {
  const result: string[] = []
  const seen = new Set<string>()

  for (const step of steps) {
    // Phase 1: focus.primaryNodeId
    if (step.focus?.primaryNodeId && !seen.has(step.focus.primaryNodeId)) {
      seen.add(step.focus.primaryNodeId)
      result.push(step.focus.primaryNodeId)
    }

    // Phase 2: substeps in order
    if (step.substeps) {
      for (const substep of step.substeps) {
        if (!seen.has(substep.nodeId)) {
          seen.add(substep.nodeId)
          result.push(substep.nodeId)
        }
      }
    }

    // Phase 3: remaining nodeIds in order
    for (const nodeId of step.nodeIds) {
      if (!seen.has(nodeId)) {
        seen.add(nodeId)
        result.push(nodeId)
      }
    }
  }

  return result
}

// ---- Internal helpers -----------------------------------------------------

/** Map StepFocus.mode to a preferred target type. */
function focusModeToPreferType(
  mode?: "definition" | "callsite" | "both",
): "definition" | "callsite" | undefined {
  if (mode === "definition") return "definition"
  if (mode === "callsite") return "callsite"
  // "both" or undefined → use standard priority
  return undefined
}

/** Build a ResolvedTarget from a WalkthroughNodeTarget. */
function resolvedFromTarget(
  nodeId: string,
  target: WalkthroughNodeTarget,
): ResolvedTarget {
  return {
    nodeId,
    file: target.file,
    range: target.range,
    source: "target",
    targetType: target.type,
    edgeId: target.type === "callsite" ? target.edgeId : undefined,
  }
}
