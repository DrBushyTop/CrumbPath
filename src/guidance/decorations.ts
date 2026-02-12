// ---------------------------------------------------------------------------
// Decoration range computation — pure functions that compute VS Code
// decoration ranges from guidance state.
//
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L142
// ---------------------------------------------------------------------------

import type { Range, WalkthroughNode, DriftStatus } from "../walkthrough/types.js"
import type { ResolvedTarget } from "../navigator/targets.js"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A decoration range with its semantic category. */
export interface DecorationEntry {
  /** The range to decorate (0-based). */
  range: Range
  /** File this range belongs to. */
  file: string
  /** Semantic category for styling. */
  category: "focus" | "step-node" | "moved" | "missing"
  /** Node ID. */
  nodeId: string
  /** Optional hover text (node label). */
  label?: string
}

// ---------------------------------------------------------------------------
// Pure computation
// ---------------------------------------------------------------------------

/**
 * Compute decoration entries for the current guidance state.
 *
 * Returns entries grouped by file path so the caller can apply them to
 * visible editors efficiently.
 *
 * @param focusTarget    - The currently focused target (strong highlight).
 * @param stepNodeIds    - Node IDs in the active step.
 * @param nodes          - All nodes in the walkthrough.
 * @param getDrift       - Function to query drift status for a node.
 */
export function computeDecorationEntries(
  focusTarget: ResolvedTarget | undefined,
  stepNodeIds: string[],
  nodes: WalkthroughNode[],
  getDrift?: (nodeId: string) => DriftStatus | undefined,
): DecorationEntry[] {
  const entries: DecorationEntry[] = []
  const focusNodeId = focusTarget?.nodeId

  for (const nodeId of stepNodeIds) {
    const node = nodes.find((n) => n.id === nodeId)
    if (!node) continue

    // Determine drift status
    const drift = getDrift?.(nodeId)

    // "missing" nodes have no range highlight
    if (drift === "missing") {
      continue
    }

    // Find the best range for this node
    const resolvedFile = resolveNodeFile(node)
    const resolvedRange = resolveNodeRange(node)
    if (!resolvedFile || !resolvedRange) continue

    // Determine category
    let category: DecorationEntry["category"]
    if (drift === "moved") {
      category = "moved"
    } else if (nodeId === focusNodeId) {
      category = "focus"
    } else {
      category = "step-node"
    }

    entries.push({
      range: resolvedRange,
      file: resolvedFile,
      category,
      nodeId,
      label: node.label,
    })
  }

  // If focusTarget points to a different file/range than any existing
  // focus entry (e.g. a callsite target in another file), add it explicitly.
  if (focusTarget) {
    const hasFocusAtTarget = entries.some(
      (e) =>
        e.category === "focus" &&
        e.file === focusTarget.file &&
        e.range.start.line === focusTarget.range.start.line,
    )
    if (!hasFocusAtTarget) {
      entries.push({
        range: focusTarget.range,
        file: focusTarget.file,
        category: "focus",
        nodeId: focusTarget.nodeId,
        label: nodes.find((n) => n.id === focusTarget.nodeId)?.label,
      })
    }
  }

  return entries
}

/**
 * Group decoration entries by file path.
 */
export function groupByFile(entries: DecorationEntry[]): Map<string, DecorationEntry[]> {
  const map = new Map<string, DecorationEntry[]>()
  for (const entry of entries) {
    const list = map.get(entry.file) ?? []
    list.push(entry)
    map.set(entry.file, list)
  }
  return map
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Resolve the best file path for a node (targets first, then file). */
function resolveNodeFile(node: WalkthroughNode): string | undefined {
  // Prefer definition target file
  if (node.targets && node.targets.length > 0) {
    const def = node.targets.find((t) => t.type === "definition")
    if (def) return def.file
    return node.targets[0].file
  }
  return node.file
}

/** Resolve the best range for a node (targets first, then range). */
function resolveNodeRange(node: WalkthroughNode): Range | undefined {
  if (node.targets && node.targets.length > 0) {
    const def = node.targets.find((t) => t.type === "definition")
    if (def) return def.range
    return node.targets[0].range
  }
  return node.range
}
