// ---------------------------------------------------------------------------
// Permission evaluation for the bundled walkthrough agent config
// (plan section 9 – Security + Permissions)
//
// This module reads and evaluates the permission rules declared in the
// extension-bundled `opencode.jsonc` so that both the extension itself and
// unit tests can assert that paths outside `.crumbpath/**` are denied.
//
// Spec: docs/walkthrough-extension/opencode-integration.md#L71
// ---------------------------------------------------------------------------

import * as fs from "node:fs"
import * as path from "node:path"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A single permission entry: either a flat verdict or a glob-keyed map. */
export type PermissionEntry = "allow" | "deny" | Record<string, "allow" | "deny">

/** The permission block for one agent. */
export interface AgentPermission {
  edit?: PermissionEntry
  bash?: PermissionEntry
  external_directory?: PermissionEntry
  task?: PermissionEntry
}

/** Shape of the parts of `opencode.jsonc` we care about. */
export interface OpenCodeConfig {
  agent?: Record<string, { permission?: AgentPermission }>
}

// ---------------------------------------------------------------------------
// Config loading
// ---------------------------------------------------------------------------

/**
 * Strip single-line `// ...` and block comments from a JSONC string so it can
 * be parsed with `JSON.parse`.
 *
 * The implementation is string-aware: it skips over characters inside JSON
 * string literals (delimited by `"`) so that URLs like `https://...` or
 * escaped sequences are preserved.
 */
export function stripJsoncComments(text: string): string {
  let result = ""
  let i = 0
  const len = text.length

  while (i < len) {
    const ch = text[i]

    // JSON string literal – copy verbatim until the closing quote
    if (ch === '"') {
      result += ch
      i++
      while (i < len) {
        const sc = text[i]
        result += sc
        i++
        if (sc === "\\") {
          // escaped char – copy the next character unconditionally
          if (i < len) {
            result += text[i]
            i++
          }
        } else if (sc === '"') {
          break
        }
      }
      continue
    }

    // Block comment: /* ... */
    if (ch === "/" && i + 1 < len && text[i + 1] === "*") {
      i += 2
      while (i < len) {
        if (text[i] === "*" && i + 1 < len && text[i + 1] === "/") {
          i += 2
          break
        }
        i++
      }
      continue
    }

    // Single-line comment: // ...
    if (ch === "/" && i + 1 < len && text[i + 1] === "/") {
      i += 2
      while (i < len && text[i] !== "\n") {
        i++
      }
      continue
    }

    // Regular character
    result += ch
    i++
  }

  return result
}

/**
 * Load and parse the bundled `opencode.jsonc` from the given config directory.
 */
export function loadBundledConfig(configDirPath: string): OpenCodeConfig {
  const filePath = path.join(configDirPath, "opencode.jsonc")
  const raw = fs.readFileSync(filePath, "utf-8")
  return JSON.parse(stripJsoncComments(raw)) as OpenCodeConfig
}

// ---------------------------------------------------------------------------
// Permission evaluation
// ---------------------------------------------------------------------------

/**
 * Evaluate whether a given `relativePath` is allowed for `edit` operations
 * according to the agent's permission rules.
 *
 * Rules follow OpenCode's semantics:
 *   - A glob-keyed map is checked from most-specific to least-specific.
 *   - `"*"` is the catch-all / default.
 *   - `.crumbpath/**` matches any path that starts with `.crumbpath/`.
 *
 * @returns `true` if the edit is allowed, `false` otherwise.
 */
export function isEditAllowed(
  permission: AgentPermission,
  relativePath: string,
): boolean {
  const edit = permission.edit
  if (edit === undefined) return true // no edit rule → allow
  if (edit === "allow") return true
  if (edit === "deny") return false

  // `edit` is a glob-keyed map.  Walk entries, checking specific globs first.
  // We use a simple prefix matcher for `dir/**` patterns, which is sufficient
  // for the patterns we ship.
  let fallback: "allow" | "deny" = "deny"

  for (const [pattern, verdict] of Object.entries(edit)) {
    if (pattern === "*") {
      fallback = verdict
      continue
    }

    if (matchGlob(pattern, relativePath)) {
      return verdict === "allow"
    }
  }

  return fallback === "allow"
}

/**
 * Minimal glob matcher that handles the `dir/**` pattern we use.
 *
 * Supported patterns:
 *   - `dir/**`  → matches any path starting with `dir/`
 *   - `*`       → wildcard (handled separately by callers)
 *   - literal   → exact match
 */
export function matchGlob(pattern: string, filePath: string): boolean {
  if (pattern.endsWith("/**")) {
    const prefix = pattern.slice(0, -3) // strip "/**"
    // Match the directory itself or anything under it
    return filePath === prefix || filePath.startsWith(prefix + "/")
  }

  // Exact match fallback
  return pattern === filePath
}
