// ---------------------------------------------------------------------------
// Decoration range computation — pure functions that compute VS Code
// decoration ranges from guidance state.
//
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L142
// ---------------------------------------------------------------------------

import type { Range, WalkthroughNode, WalkthroughStep, DriftStatus } from "../walkthrough/types.js"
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
  /** Phantom inline comment text to show after the last line of the range. */
  phantomText?: string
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
 * @param activeStep     - The active step (used for phantom text derivation).
 */
export function computeDecorationEntries(
  focusTarget: ResolvedTarget | undefined,
  stepNodeIds: string[],
  nodes: WalkthroughNode[],
  getDrift?: (nodeId: string) => DriftStatus | undefined,
  activeStep?: WalkthroughStep,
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

    const isFocus = nodeId === focusNodeId
    entries.push({
      range: resolvedRange,
      file: resolvedFile,
      category,
      nodeId,
      label: node.label,
      phantomText: computePhantomText(node, activeStep, isFocus),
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
      const focusNode = nodes.find((n) => n.id === focusTarget.nodeId)
      entries.push({
        range: focusTarget.range,
        file: focusTarget.file,
        category: "focus",
        nodeId: focusTarget.nodeId,
        label: focusNode?.label,
        phantomText: focusNode
          ? computePhantomText(focusNode, activeStep, true)
          : undefined,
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

// ---------------------------------------------------------------------------
// Phantom text computation — pure functions
// ---------------------------------------------------------------------------

/**
 * Maximum length for phantom text before truncation.
 *
 * The editor surface renders this via multiple short CodeLens lines, so we can
 * keep more context without relying on line wrapping.
 */
const PHANTOM_MAX_LENGTH = 280

/**
 * Derive a short phantom inline comment for a decoration entry.
 *
 * Priority:
 *   1. node.summaryMd (first line, stripped of markdown bold/italic)
 *   2. Active step narrationMd (first sentence, up to PHANTOM_MAX_LENGTH chars)
 *   3. Node label as fallback
 *
 * Only the focus node gets phantom text to avoid clutter.
 *
 * @param node          - The walkthrough node.
 * @param activeStep    - The currently active step (for narration context).
 * @param isFocusNode   - Whether this is the currently focused node.
 */
export function computePhantomText(
  node: WalkthroughNode,
  activeStep: WalkthroughStep | undefined,
  isFocusNode: boolean,
): string | undefined {
  // Only show phantom text for the focus node to avoid clutter
  if (!isFocusNode) return undefined

  // Priority 1: node.summaryMd (first meaningful line, markdown stripped)
  if (node.summaryMd) {
    const cleaned = stripBasicMarkdown(node.summaryMd)
    if (cleaned.length > 0) {
      return truncate(stripBrandPrefix(cleaned), PHANTOM_MAX_LENGTH)
    }
  }

  // Priority 2: extract first sentence from step narration
  if (activeStep?.narrationMd) {
    const sentence = extractFirstSentence(activeStep.narrationMd)
    if (sentence.length > 0) {
      return truncate(stripBrandPrefix(sentence), PHANTOM_MAX_LENGTH)
    }
  }

  // Priority 3: node label as fallback
  if (node.label) {
    return truncate(stripBrandPrefix(node.label), PHANTOM_MAX_LENGTH)
  }

  return undefined
}

function stripBrandPrefix(text: string): string {
  // Some older generated walkthroughs included the product name in summaries.
  // Remove it so the UI doesn't show "CrumbPath" repeatedly.
  return text
    .replace(/^\s*crumbpath\s*(?:--|:|-)?\s*/i, "")
    .trim()
}

/**
 * Strip basic Markdown formatting (bold, italic, inline code, links)
 * and return the first non-empty line.
 */
function stripBasicMarkdown(md: string): string {
  const firstLine = md.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? ""
  return firstLine
    .replace(/\*\*(.+?)\*\*/g, "$1")      // bold
    .replace(/__(.+?)__/g, "$1")           // bold alt
    .replace(/\*(.+?)\*/g, "$1")           // italic
    .replace(/_(.+?)_/g, "$1")             // italic alt
    .replace(/`(.+?)`/g, "$1")             // inline code
    .replace(/\[(.+?)\]\(.*?\)/g, "$1")    // links
    .replace(/^#+\s*/, "")                 // heading markers
    .trim()
}

/**
 * Extract the first sentence from a Markdown string.
 * Splits on `.` followed by a space, newline, or end-of-string.
 */
function extractFirstSentence(md: string): string {
  const stripped = stripBasicMarkdown(md)
  // Match up to the first sentence-ending punctuation followed by a boundary
  const match = stripped.match(/^(.+?[.!?])(?:\s|$)/)
  return match ? match[1].trim() : stripped
}

/** Truncate a string to maxLen, appending "…" if truncated. */
function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return text.slice(0, maxLen - 1) + "…"
}
