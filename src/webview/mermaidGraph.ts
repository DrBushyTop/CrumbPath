// ---------------------------------------------------------------------------
// mermaidGraph – generates Mermaid flowchart LR syntax from walkthrough
// nodes and edges.
//
// Spec: docs/walkthrough-extension/walkthrough-format.md#L104
//
// Pure function — no VS Code API dependency; fully unit-testable.
// ---------------------------------------------------------------------------

import type { WalkthroughNode, WalkthroughEdge } from "../walkthrough/types.js"

// ---- Helpers --------------------------------------------------------------

/**
 * Sanitise a label for use inside Mermaid node brackets.
 * Escapes characters that could break Mermaid syntax.
 */
function sanitiseLabel(label: string): string {
  return label
    .replace(/"/g, "#quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

/**
 * Capitalise the first letter of a string (for subgraph titles).
 */
function capitalise(s: string): string {
  if (s.length === 0) return s
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/**
 * Generate a stable Mermaid node ID from a walkthrough node ID.
 * Mermaid IDs must be alphanumeric (plus underscores/hyphens).
 */
function toMermaidId(nodeId: string): string {
  return nodeId.replace(/[^a-zA-Z0-9_-]/g, "_")
}

/**
 * Determine the Mermaid node shape based on the node kind.
 * - query/table → cylinder `[(…)]`
 * - others → rounded rectangle `[…]`
 */
function formatNode(node: WalkthroughNode): string {
  const id = toMermaidId(node.id)
  const label = sanitiseLabel(node.label)
  if (node.kind === "query" || node.kind === "table") {
    return `${id}[("${label}")]`
  }
  return `${id}["${label}"]`
}

// ---- Public API -----------------------------------------------------------

/**
 * Build a tag → node list mapping. Nodes without tags go into "ungrouped".
 */
function groupByTag(nodes: WalkthroughNode[]): Map<string, WalkthroughNode[]> {
  const groups = new Map<string, WalkthroughNode[]>()

  for (const node of nodes) {
    const tag = node.tags?.[0] ?? "ungrouped"
    const list = groups.get(tag)
    if (list) {
      list.push(node)
    } else {
      groups.set(tag, [node])
    }
  }

  return groups
}

/**
 * Generate a Mermaid flowchart LR string from walkthrough nodes and edges.
 *
 * When nodes have tags, they are grouped into subgraphs by their first tag.
 * If no tags exist, all nodes appear at the top level.
 *
 * @param nodes - Walkthrough graph nodes.
 * @param edges - Directed edges between nodes.
 * @returns A complete Mermaid flowchart definition string.
 */
export function generateMermaidFlowchart(
  nodes: WalkthroughNode[],
  edges: WalkthroughEdge[],
): string {
  const lines: string[] = ["flowchart LR"]
  const groups = groupByTag(nodes)
  const hasClusters = !(groups.size === 1 && groups.has("ungrouped"))

  if (hasClusters) {
    // Render subgraphs by tag
    for (const [tag, tagNodes] of groups) {
      const title = capitalise(tag)
      lines.push(`  subgraph ${title}`)
      for (const node of tagNodes) {
        lines.push(`    ${formatNode(node)}`)
      }
      lines.push("  end")
    }
  } else {
    // No tags — flat list
    for (const node of nodes) {
      lines.push(`  ${formatNode(node)}`)
    }
  }

  // Edges
  if (edges.length > 0) {
    lines.push("")
    for (const edge of edges) {
      const from = toMermaidId(edge.from)
      const to = toMermaidId(edge.to)
      lines.push(`  ${from} -->|${edge.type}| ${to}`)
    }
  }

  return lines.join("\n")
}

/**
 * Generate a stable ASCII graph from walkthrough nodes and edges.
 *
 * Groups nodes by their first tag (layer), then renders a layered view
 * with arrows between layers.
 *
 * Spec: docs/walkthrough-extension/walkthrough-format.md#L153
 *
 * @param nodes - Walkthrough graph nodes.
 * @param edges - Directed edges between nodes.
 * @returns A stable ASCII representation of the graph.
 */
export function generateAsciiGraph(
  nodes: WalkthroughNode[],
  edges: WalkthroughEdge[],
): string {
  const groups = groupByTag(nodes)
  const nodeById = new Map(nodes.map((n) => [n.id, n]))
  const lines: string[] = []

  // Build an ordered list of layers. Use edge order to determine layer sequence.
  const layerOrder: string[] = []
  const seen = new Set<string>()

  // Seed with 'from' nodes first, then 'to' nodes, preserving edge order
  for (const edge of edges) {
    const fromNode = nodeById.get(edge.from)
    const toNode = nodeById.get(edge.to)
    const fromTag = fromNode?.tags?.[0] ?? "ungrouped"
    const toTag = toNode?.tags?.[0] ?? "ungrouped"

    if (!seen.has(fromTag)) {
      seen.add(fromTag)
      layerOrder.push(fromTag)
    }
    if (!seen.has(toTag)) {
      seen.add(toTag)
      layerOrder.push(toTag)
    }
  }

  // Add any groups that had no edges
  for (const tag of groups.keys()) {
    if (!seen.has(tag)) {
      layerOrder.push(tag)
    }
  }

  // Determine label column width for alignment
  const tagLabels = layerOrder.map((t) => `[${capitalise(t)}]`)
  const maxTagWidth = Math.max(...tagLabels.map((l) => l.length), 0)

  for (let i = 0; i < layerOrder.length; i++) {
    const tag = layerOrder[i]
    const tagLabel = `[${capitalise(tag)}]`
    const tagNodes = groups.get(tag) ?? []

    for (let j = 0; j < tagNodes.length; j++) {
      const node = tagNodes[j]
      const prefix = j === 0 ? tagLabel.padEnd(maxTagWidth) : " ".repeat(maxTagWidth)
      lines.push(`${prefix}  ${node.label}`)
    }

    // Add arrow between layers (unless last layer)
    if (i < layerOrder.length - 1) {
      const indent = " ".repeat(Math.floor(maxTagWidth / 2))
      lines.push(`${indent}  |`)
      lines.push(`${indent}  v`)
    }
  }

  return lines.join("\n")
}

// Re-export for tests
export { toMermaidId, sanitiseLabel, groupByTag }
