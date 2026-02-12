// ---------------------------------------------------------------------------
// Drift Detector – compares stored node fingerprints to current workspace
// content to determine per-node drift status.
//
// Plan §6 – Drift Detection
// Spec: docs/walkthrough-extension/walkthrough-format.md#L63
//       docs/walkthrough-extension/overview.md#L42
//       docs/walkthrough-extension/extension-architecture.md#L101
//
// Statuses:
//   unchanged    – fingerprint matches current file content
//   changed      – textHash or rangeHash differs (symbol text was edited)
//   moved        – symbol likely still exists but range is stale/out-of-bounds,
//                  or rangeHash mismatches AND symbol can be found elsewhere in
//                  the file via deterministic fallback search
//   missing      – file no longer exists in the workspace
//   flow_changed – outgoingEdgeHash differs (optional, separate pass)
//
// The detector is a pure-function module.  It accepts a file-reading
// abstraction (`ReadFile`) so it can be tested without VS Code APIs.
// ---------------------------------------------------------------------------

import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import type { DriftStatus, Range, Walkthrough, WalkthroughNode } from "./types.js"
import { stableHash } from "./hash.js"

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Detailed drift result for a single node. */
export interface NodeDriftResult {
  /** The computed drift status. */
  status: DriftStatus
  /** Human-readable explanation. */
  detail: string
  /** Current text hash (if file was readable). */
  currentTextHash?: string
  /** Stored text hash from the fingerprint. */
  storedTextHash?: string
}

/** Map of nodeId → drift result. */
export type DriftReport = Map<string, NodeDriftResult>

/**
 * Abstraction for reading file content.
 * In production this wraps `fs.readFileSync`; tests can inject a stub.
 *
 * @returns The file content as a string, or `null` if the file does not exist.
 */
export type ReadFileFn = (absolutePath: string) => string | null

// ---------------------------------------------------------------------------
// Default ReadFile implementation (Node fs)
// ---------------------------------------------------------------------------

/**
 * Default file reader: resolves `repoRelativePath` against `workspaceRoot`
 * and returns file contents or `null` if the file doesn't exist.
 */
export function fsReadFile(absolutePath: string): string | null {
  try {
    if (!existsSync(absolutePath)) return null
    return readFileSync(absolutePath, "utf-8")
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Core drift computation
// ---------------------------------------------------------------------------

/**
 * Extract the text covered by a range from the file content.
 * Returns `null` if the range is out of bounds.
 */
function extractRangeText(
  content: string,
  range: Range,
): string | null {
  const lines = content.split("\n")
  const { start, end } = range

  if (start.line >= lines.length) return null
  if (end.line >= lines.length) return null

  // Build the text slice covered by the range
  if (start.line === end.line) {
    return lines[start.line].slice(start.character, end.character)
  }

  const parts: string[] = []
  parts.push(lines[start.line].slice(start.character))
  for (let i = start.line + 1; i < end.line; i++) {
    parts.push(lines[i])
  }
  parts.push(lines[end.line].slice(0, end.character))
  return parts.join("\n")
}

/**
 * Attempt to find a symbol by name in the file content.
 * Returns true if a function/class/variable declaration with that name exists.
 *
 * This is a lightweight deterministic heuristic (regex-based) that avoids
 * requiring VS Code language services.  It handles common declaration
 * patterns in TypeScript/JavaScript, Python, Go, Rust, Java, etc.
 *
 * Spec: docs/walkthrough-extension/extension-architecture.md#L101
 *       (symbol fallback guidance)
 */
function symbolExistsInFile(content: string, symbolName: string): boolean {
  if (!symbolName) return false
  // Escape regex special chars in symbol name
  const escaped = symbolName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  // Match common declaration patterns
  const patterns = [
    // JS/TS: function name, class Name, const/let/var name
    new RegExp(`\\b(?:function|class|const|let|var|type|interface|enum)\\s+${escaped}\\b`),
    // Python: def name, class Name
    new RegExp(`\\b(?:def|class)\\s+${escaped}\\b`),
    // Go: func name, type Name
    new RegExp(`\\b(?:func|type)\\s+${escaped}\\b`),
    // Rust: fn name, struct Name, enum Name
    new RegExp(`\\b(?:fn|struct|enum|trait|impl)\\s+${escaped}\\b`),
    // Java/C#: public/private/protected ... name(
    new RegExp(`\\b${escaped}\\s*\\(`),
  ]
  return patterns.some((p) => p.test(content))
}

/**
 * Deterministic fallback: search for the stored range text elsewhere in the
 * file.  Returns true if the normalised stored range text appears anywhere
 * in the normalised file content outside the original range.
 *
 * This covers the case where a symbol body was moved (e.g. reordered) within
 * the same file.
 */
function storedRangeTextFoundElsewhere(
  content: string,
  storedRangeHash: string,
  node: WalkthroughNode,
): boolean {
  if (!node.range || !node.symbol?.name) return false

  // Strategy: scan the file for every declaration of the symbol name and
  // check if any occurrence's surrounding text (approximated by a generous
  // line window) hashes to the stored rangeHash.
  //
  // Since we don't have a precise range from language services, we use a
  // simple heuristic: find lines that contain a declaration of the symbol
  // and grab enough surrounding lines to cover the original range size.
  const lines = content.split("\n")
  const originalLineCount =
    (node.range.end.line - node.range.start.line) + 1

  const escaped = node.symbol.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const declPattern = new RegExp(`\\b(?:function|class|const|let|var|def|func|fn|type|interface|enum)\\s+${escaped}\\b`)

  for (let i = 0; i < lines.length; i++) {
    if (!declPattern.test(lines[i])) continue
    // Skip if this is the original range start
    if (i === node.range.start.line) continue

    // Grab a block of `originalLineCount` lines starting at this declaration
    const blockEnd = Math.min(i + originalLineCount, lines.length)
    const block = lines.slice(i, blockEnd).join("\n")
    if (stableHash(block) === storedRangeHash) {
      return true
    }
  }

  return false
}

/**
 * Check whether the stored range is out of bounds for the current file
 * content, indicating the file changed enough that the range no longer
 * addresses valid lines.
 */
function isRangeOutOfBounds(content: string, range: Range): boolean {
  const lineCount = content.split("\n").length
  return range.start.line >= lineCount || range.end.line >= lineCount
}

/**
 * Compute drift for a single node against current workspace content.
 */
function computeSingleNodeDrift(
  node: WalkthroughNode,
  workspaceRoot: string,
  readFile: ReadFileFn,
): NodeDriftResult {
  // --- No file on node: treat as unchanged (abstract/virtual node) ---
  if (!node.file) {
    return { status: "unchanged", detail: "Node has no file reference (virtual node)." }
  }

  const absolutePath = resolve(workspaceRoot, node.file)
  const content = readFile(absolutePath)

  // --- File missing ---
  if (content === null) {
    return {
      status: "missing",
      detail: `File "${node.file}" no longer exists in the workspace.`,
      storedTextHash: node.fingerprint?.textHash,
    }
  }

  // --- No fingerprint: can't compare hashes, treat as unchanged ---
  if (!node.fingerprint) {
    return {
      status: "unchanged",
      detail: "No fingerprint stored; assuming unchanged.",
    }
  }

  const fp = node.fingerprint

  // --- Compare textHash ---
  if (fp.textHash) {
    // --- Check if the stored range is now out of bounds ---
    // If the range is stale/out-of-bounds but the symbol can be found
    // elsewhere in the file, this is a "moved" status.
    if (node.range && isRangeOutOfBounds(content, node.range)) {
      if (node.symbol?.name && symbolExistsInFile(content, node.symbol.name)) {
        return {
          status: "moved",
          detail: `Range out of bounds but symbol "${node.symbol.name}" still exists in file.`,
          currentTextHash: stableHash(content),
          storedTextHash: fp.textHash,
        }
      }
      // Range out of bounds and symbol not found — treat as changed
      // (file exists but we can't locate the node)
      return {
        status: "changed",
        detail: `Range out of bounds and symbol not found for node "${node.id}".`,
        currentTextHash: stableHash(content),
        storedTextHash: fp.textHash,
      }
    }

    // If rangeHash is present, compare against range text specifically
    if (fp.rangeHash && node.range) {
      const rangeText = extractRangeText(content, node.range)
      if (rangeText !== null) {
        const currentRangeHash = stableHash(rangeText)
        if (currentRangeHash === fp.rangeHash) {
          return {
            status: "unchanged",
            detail: "Range hash matches.",
            currentTextHash: currentRangeHash,
            storedTextHash: fp.rangeHash,
          }
        }
      }
    }

    // Compare the full normalised file text hash to textHash
    const currentTextHash = stableHash(content)
    if (currentTextHash === fp.textHash) {
      return {
        status: "unchanged",
        detail: "Text hash matches.",
        currentTextHash,
        storedTextHash: fp.textHash,
      }
    }

    // --- Hash differs — classify as changed vs moved ---
    if (node.symbol?.name && symbolExistsInFile(content, node.symbol.name)) {
      // Symbol still exists in the file
      if (node.range) {
        const rangeText = extractRangeText(content, node.range)

        if (rangeText !== null) {
          const rangeHash = stableHash(rangeText)
          // If rangeHash matches stored, symbol is at the same range — it's
          // a surrounding-code change that affected the full-file hash but
          // not the range itself.
          if (fp.rangeHash && rangeHash === fp.rangeHash) {
            return {
              status: "unchanged",
              detail: "Range content unchanged (surrounding code changed).",
              currentTextHash,
              storedTextHash: fp.textHash,
            }
          }

          // rangeHash differs — check if the stored range text can be found
          // elsewhere in the file (symbol body was moved/reordered).
          if (fp.rangeHash && storedRangeTextFoundElsewhere(content, fp.rangeHash, node)) {
            return {
              status: "moved",
              detail: `Symbol "${node.symbol.name}" moved within file (stored range text found at new location).`,
              currentTextHash,
              storedTextHash: fp.textHash,
            }
          }
        } else {
          // Range text is null (range out of bounds handled above, but belt-and-suspenders)
          return {
            status: "moved",
            detail: `Range invalid but symbol "${node.symbol.name}" still found in file.`,
            currentTextHash,
            storedTextHash: fp.textHash,
          }
        }

        // Range text differs and stored text not found elsewhere — the
        // symbol's body was edited in place.
        return {
          status: "changed",
          detail: `Symbol text changed for "${node.symbol.name}" (symbol still present at same location).`,
          currentTextHash,
          storedTextHash: fp.textHash,
        }
      }
      // No range but symbol exists — can't distinguish changed vs moved,
      // but file hash differs, so the symbol's context changed.
      return {
        status: "changed",
        detail: `Text hash differs; symbol "${node.symbol.name}" still found.`,
        currentTextHash,
        storedTextHash: fp.textHash,
      }
    }

    // Symbol not found in the same file — file exists but the node's
    // symbol is gone. This could mean the symbol was renamed or removed.
    // We don't scan other files (too expensive without language services),
    // so we mark it as "changed" when the file still exists.
    return {
      status: "changed",
      detail: `Text hash differs for node "${node.id}" (symbol not found).`,
      currentTextHash,
      storedTextHash: fp.textHash,
    }
  }

  // --- No textHash in fingerprint: assume unchanged unless file is missing ---
  return {
    status: "unchanged",
    detail: "No textHash in fingerprint; assuming unchanged.",
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Compute drift status for every node in a walkthrough.
 *
 * @param walkthrough   – The parsed walkthrough JSON.
 * @param workspaceRoot – Absolute path to the workspace root directory.
 * @param readFile      – File reader function (defaults to `fsReadFile`).
 * @returns A map of nodeId → drift result.
 */
export function computeNodeDrift(
  walkthrough: Walkthrough,
  workspaceRoot: string,
  readFile: ReadFileFn = fsReadFile,
): DriftReport {
  const report: DriftReport = new Map()

  for (const node of walkthrough.nodes) {
    report.set(
      node.id,
      computeSingleNodeDrift(node, workspaceRoot, readFile),
    )
  }

  return report
}

/**
 * Check outgoing-edge hashes for flow_changed detection.
 *
 * This is a separate pass because it requires comparing stored edge hashes
 * with current edge data. If `outgoingEdgeHash` is not present on the
 * fingerprint, the node is skipped.
 *
 * Nodes already marked as `missing` are not re-evaluated.
 *
 * @param walkthrough   – The parsed walkthrough JSON.
 * @param report        – The existing drift report to augment (mutated in place).
 * @param currentOutgoingEdgeHashes – Map of nodeId → current outgoing edge hash.
 *                                     If not provided, flow_changed detection is skipped.
 */
export function detectFlowChanges(
  walkthrough: Walkthrough,
  report: DriftReport,
  currentOutgoingEdgeHashes?: Map<string, string>,
): void {
  if (!currentOutgoingEdgeHashes) return

  for (const node of walkthrough.nodes) {
    const existing = report.get(node.id)
    // Don't override missing status
    if (!existing || existing.status === "missing") continue
    // Need stored outgoingEdgeHash to compare
    if (!node.fingerprint?.outgoingEdgeHash) continue

    const currentHash = currentOutgoingEdgeHashes.get(node.id)
    if (currentHash && currentHash !== node.fingerprint.outgoingEdgeHash) {
      report.set(node.id, {
        status: "flow_changed",
        detail: `Outgoing edge hash changed for node "${node.id}".`,
        currentTextHash: existing.currentTextHash,
        storedTextHash: existing.storedTextHash,
      })
    }
  }
}
