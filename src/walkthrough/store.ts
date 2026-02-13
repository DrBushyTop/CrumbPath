// ---------------------------------------------------------------------------
// WalkthroughStore – discovers and loads walkthroughs from the workspace.
//
// Sources:
//   1. Repo files: `.crumbpath/*.json` under the workspace root (first folder)
//   2. Local drafts: VS Code extension storage (workspaceState)
//
// Task 2.1 – Walkthrough Store (Repo + Drafts)
// Spec: docs/walkthrough-extension/extension-architecture.md#L7
//       docs/walkthrough-extension/overview.md#L21
//       docs/walkthrough-extension/overview.md#L28
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import { parseWalkthroughJson, WalkthroughValidationError } from "./parseWalkthrough.js"
import { logInfo, logWarn, logError } from "../log.js"
import type { Walkthrough } from "./types.js"
import { stableHash } from "./hash.js"

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The directory name where walkthrough artifacts are stored. */
const CRUMBPATH_DIR = ".crumbpath"

/** File pattern for walkthrough JSON files. */
const JSON_GLOB = "*.json"

/** Key prefix for drafts stored in workspaceState. */
const DRAFT_KEY_PREFIX = "crumbpath.draft."

/** Key that holds the list of all draft names (for enumeration). */
const DRAFT_INDEX_KEY = "crumbpath.draftIndex"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Provenance: where a walkthrough was loaded from. */
export type WalkthroughSource = "repo" | "draft"

/** A walkthrough with metadata about where it came from. */
export interface StoredWalkthrough {
  /** Human-readable name derived from filename (without extension). */
  name: string
  /** Whether this came from the repo or local draft storage. */
  source: WalkthroughSource
  /** The parsed and validated walkthrough data. */
  walkthrough: Walkthrough
  /** Absolute URI for repo-sourced walkthroughs; undefined for drafts. */
  uri?: vscode.Uri
}

// ---------------------------------------------------------------------------
// WalkthroughStore
// ---------------------------------------------------------------------------

/**
 * Discovers and manages walkthroughs from two sources:
 *
 * 1. **Repo**: `.crumbpath/*.json` files in the workspace root (first folder).
 * 2. **Drafts**: Serialised in VS Code `workspaceState` for local-only storage.
 *
 * The store validates every walkthrough at load time using the Zod schema.
 * Invalid files are logged and skipped (never surfaced as valid entries).
 */
export class WalkthroughStore implements vscode.Disposable {
  private _context: vscode.ExtensionContext | undefined
  private _fileWatcher: vscode.FileSystemWatcher | undefined

  /** Event that fires when the inventory changes (file added/removed/changed). */
  private _onDidChange = new vscode.EventEmitter<void>()
  readonly onDidChange: vscode.Event<void> = this._onDidChange.event

  // -----------------------------------------------------------------------
  // Lifecycle
  // -----------------------------------------------------------------------

  /**
   * Initialise the store with an extension context.
   * Call this once from `activate()`.
   *
   * Sets up a FileSystemWatcher on `.crumbpath/*.json` so callers can
   * subscribe to `onDidChange` for reactive updates.
   */
  init(context: vscode.ExtensionContext): void {
    this._context = context

    // Watch for changes in .crumbpath/ under the first workspace folder
    const root = this._workspaceRoot()
    if (root) {
      const pattern = new vscode.RelativePattern(root, `${CRUMBPATH_DIR}/${JSON_GLOB}`)
      this._fileWatcher = vscode.workspace.createFileSystemWatcher(pattern)
      this._fileWatcher.onDidCreate(() => this._onDidChange.fire())
      this._fileWatcher.onDidChange(() => this._onDidChange.fire())
      this._fileWatcher.onDidDelete(() => this._onDidChange.fire())
      context.subscriptions.push(this._fileWatcher)
    }
  }

  dispose(): void {
    this._onDidChange.dispose()
    this._fileWatcher?.dispose()
  }

  // -----------------------------------------------------------------------
  // Public API – repo walkthroughs
  // -----------------------------------------------------------------------

  /**
   * Discover and parse all `.crumbpath/*.json` files in the workspace.
   *
   * Returns an array of validated walkthroughs. Files that fail validation
   * are logged as warnings and excluded from the result.
   */
  async loadRepoWalkthroughs(): Promise<StoredWalkthrough[]> {
    const root = this._workspaceRoot()
    if (!root) {
      logWarn("WalkthroughStore: no workspace folder open — cannot discover repo walkthroughs")
      return []
    }

    const crumbpathUri = vscode.Uri.joinPath(root.uri, CRUMBPATH_DIR)

    // Check if the directory exists
    let entries: [string, vscode.FileType][]
    try {
      entries = await vscode.workspace.fs.readDirectory(crumbpathUri)
    } catch {
      // Directory doesn't exist — that's fine, just no walkthroughs yet
      logInfo("WalkthroughStore: .crumbpath/ not found in workspace root")
      return []
    }

    const jsonFiles = entries.filter(
      ([name, type]) => type === vscode.FileType.File && name.endsWith(".json"),
    )

    if (jsonFiles.length === 0) {
      logInfo("WalkthroughStore: .crumbpath/ exists but contains no JSON files")
      return []
    }

    const results: StoredWalkthrough[] = []

    for (const [fileName] of jsonFiles) {
      const fileUri = vscode.Uri.joinPath(crumbpathUri, fileName)
      try {
        const raw = await vscode.workspace.fs.readFile(fileUri)
        const text = new TextDecoder("utf-8").decode(raw)
        const parsed = JSON.parse(text)
        const walkthrough = parseWalkthroughJson(parsed, fileName)

        const name = fileName.replace(/\.json$/, "")
        results.push({ name, source: "repo", walkthrough, uri: fileUri })
        logInfo(`WalkthroughStore: loaded repo walkthrough "${name}"`)
      } catch (err) {
        if (err instanceof WalkthroughValidationError) {
          logWarn(`WalkthroughStore: skipping invalid file "${fileName}": ${err.message}`)
        } else if (err instanceof SyntaxError) {
          logWarn(`WalkthroughStore: skipping malformed JSON "${fileName}": ${err.message}`)
        } else {
          const msg = err instanceof Error ? err.message : String(err)
          logError(`WalkthroughStore: error reading "${fileName}": ${msg}`)
        }
      }
    }

    logInfo(`WalkthroughStore: discovered ${results.length} repo walkthrough(s)`)
    return results
  }

  // -----------------------------------------------------------------------
  // Public API – drafts (workspaceState)
  // -----------------------------------------------------------------------

  /**
   * Drafts are scoped to the current workspace folder (first workspace root).
   * This prevents drafts from bleeding across unrelated workspaces.
   */
  private _draftScopeId(): string | undefined {
    const root = this._workspaceRoot()
    if (!root) return undefined
    // Shorten for key readability; SHA-256 hex is stable.
    return stableHash(root.uri.fsPath).slice(0, 12)
  }

  private _draftIndexKey(): string {
    const scope = this._draftScopeId()
    if (!scope) {
      throw new Error(
        "WalkthroughStore: no workspace folder open — drafts are scoped to a workspace",
      )
    }
    return `${DRAFT_INDEX_KEY}.${scope}`
  }

  private _draftKey(name: string): string {
    const scope = this._draftScopeId()
    if (!scope) {
      throw new Error(
        "WalkthroughStore: no workspace folder open — drafts are scoped to a workspace",
      )
    }
    return `${DRAFT_KEY_PREFIX}${scope}.${name}`
  }

  /**
   * List all draft walkthroughs stored in workspaceState.
   */
  async listDrafts(): Promise<StoredWalkthrough[]> {
    const ctx = this._requireContext()

    // No workspace root => no scoped drafts
    if (!this._workspaceRoot()) return []

    const indexKey = this._draftIndexKey()
    const index = ctx.workspaceState.get<string[]>(indexKey, [])

    const results: StoredWalkthrough[] = []
    for (const name of index) {
      const key = this._draftKey(name)
      const raw = ctx.workspaceState.get<unknown>(key)
      if (raw == null) {
        logWarn(`WalkthroughStore: draft "${name}" listed in index but not found in storage`)
        continue
      }

      try {
        const walkthrough = parseWalkthroughJson(raw, `draft:${name}`)
        results.push({ name, source: "draft", walkthrough })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        logWarn(`WalkthroughStore: skipping invalid draft "${name}": ${msg}`)
      }
    }

    return results
  }

  /**
   * Save (create or update) a draft walkthrough in workspaceState.
   *
   * The walkthrough is validated before saving — invalid data is rejected.
   *
   * @param name  - A short identifier for the draft (e.g. "login-flow").
   * @param data  - The walkthrough data to store.
   * @throws {WalkthroughValidationError} if the data fails validation.
   */
  async saveDraft(name: string, data: unknown): Promise<void> {
    const ctx = this._requireContext()
    const indexKey = this._draftIndexKey()

    // Validate before storing
    const walkthrough = parseWalkthroughJson(data, `draft:${name}`)

    // Store the validated data (as plain object, not the typed result)
    const key = this._draftKey(name)
    await ctx.workspaceState.update(key, data)

    // Update the index
    const index = ctx.workspaceState.get<string[]>(indexKey, [])
    if (!index.includes(name)) {
      await ctx.workspaceState.update(indexKey, [...index, name])
    }

    logInfo(`WalkthroughStore: saved draft "${name}" (v${walkthrough.version})`)
  }

  /**
   * Delete a draft walkthrough from workspaceState.
   *
   * @param name - The draft identifier to delete.
   * @returns `true` if the draft existed and was deleted, `false` otherwise.
   */
  async deleteDraft(name: string): Promise<boolean> {
    const ctx = this._requireContext()

    // No workspace root => nothing to delete (scoped drafts)
    if (!this._workspaceRoot()) return false

    const indexKey = this._draftIndexKey()

    const index = ctx.workspaceState.get<string[]>(indexKey, [])
    if (!index.includes(name)) {
      logWarn(`WalkthroughStore: draft "${name}" not found — nothing to delete`)
      return false
    }

    const key = this._draftKey(name)
    await ctx.workspaceState.update(key, undefined) // delete from storage
    await ctx.workspaceState.update(
      indexKey,
      index.filter((n) => n !== name),
    )

    logInfo(`WalkthroughStore: deleted draft "${name}"`)
    return true
  }

  /**
   * Retrieve a single draft by name.
   *
   * @returns The parsed walkthrough or `undefined` if not found.
   */
  async getDraft(name: string): Promise<StoredWalkthrough | undefined> {
    const ctx = this._requireContext()

    if (!this._workspaceRoot()) return undefined

    const key = this._draftKey(name)
    const raw = ctx.workspaceState.get<unknown>(key)
    if (raw == null) return undefined

    try {
      const walkthrough = parseWalkthroughJson(raw, `draft:${name}`)
      return { name, source: "draft", walkthrough }
    } catch {
      return undefined
    }
  }

  /**
   * Retrieve the raw (unparsed) draft data for a given name.
   * Used when persisting a draft to the repo as JSON.
   *
   * @returns The raw data object or `undefined` if not found.
   */
  getDraftRaw(name: string): unknown | undefined {
    const ctx = this._requireContext()

    if (!this._workspaceRoot()) return undefined

    const key = this._draftKey(name)
    return ctx.workspaceState.get<unknown>(key) ?? undefined
  }

  // -----------------------------------------------------------------------
  // Public API – repo deletion
  // -----------------------------------------------------------------------

  /**
   * Delete a repo-backed walkthrough by name.
   * Removes `.crumbpath/<name>.json` and best-effort `.crumbpath/<name>.md`.
   */
  async deleteRepoWalkthrough(name: string): Promise<void> {
    const root = this._workspaceRoot()
    if (!root) {
      throw new Error(
        "WalkthroughStore: no workspace folder open — cannot delete repo walkthrough",
      )
    }

    const crumbpathUri = vscode.Uri.joinPath(root.uri, CRUMBPATH_DIR)
    const jsonUri = vscode.Uri.joinPath(crumbpathUri, `${name}.json`)
    const mdUri = vscode.Uri.joinPath(crumbpathUri, `${name}.md`)

    await vscode.workspace.fs.delete(jsonUri)
    // Best-effort cleanup of the markdown sibling
    try {
      await vscode.workspace.fs.delete(mdUri)
    } catch {
      // ignore
    }

    this._onDidChange.fire()
    logInfo(`WalkthroughStore: deleted repo walkthrough "${name}"`)
  }

  // -----------------------------------------------------------------------
  // Public API – save draft to repo
  // -----------------------------------------------------------------------

  /**
   * Persist a cached draft walkthrough to the repository as
   * `.crumbpath/<name>.json`.
   *
   * After a successful write the draft is removed from workspaceState so
   * it no longer appears as a separate "(draft)" entry.
   *
   * @param name - The draft identifier to save.
   * @param overwrite - When `true`, overwrite an existing repo file with the
   *   same name. When `false` (default) the call throws if a collision is
   *   detected.
   * @returns The URI of the written file.
   * @throws {Error} if the draft doesn't exist, no workspace is open, or a
   *   name collision is detected and `overwrite` is false.
   */
  async saveToRepo(
    name: string,
    overwrite = false,
  ): Promise<vscode.Uri> {
    const ctx = this._requireContext()
    const root = this._workspaceRoot()
    if (!root) {
      throw new Error(
        "WalkthroughStore: no workspace folder open — cannot save to repository",
      )
    }

    // Retrieve raw draft data
    const raw = this.getDraftRaw(name)
    if (raw == null) {
      throw new Error(
        `WalkthroughStore: draft "${name}" not found — nothing to save`,
      )
    }

    // Validate before writing (belt-and-suspenders)
    parseWalkthroughJson(raw, `draft:${name}`)

    const crumbpathUri = vscode.Uri.joinPath(root.uri, CRUMBPATH_DIR)
    const fileUri = vscode.Uri.joinPath(crumbpathUri, `${name}.json`)

    // Check for name collisions
    if (!overwrite) {
      try {
        await vscode.workspace.fs.stat(fileUri)
        // File exists — collision
        throw new Error(
          `A walkthrough named "${name}" already exists in the repository ` +
            `(.crumbpath/${name}.json). Use overwrite or choose a different name.`,
        )
      } catch (err) {
        // If stat threw because the file doesn't exist, that's expected — continue.
        // Re-throw our own collision error.
        if (err instanceof Error && err.message.includes("already exists")) {
          throw err
        }
        // FileNotFound is fine
      }
    }

    // Write the file (creates the directory if needed via workspace.fs)
    const bytes = new TextEncoder().encode(JSON.stringify(raw, null, 2))
    await vscode.workspace.fs.writeFile(fileUri, bytes)

    logInfo(`WalkthroughStore: saved draft "${name}" to repo — ${fileUri.fsPath}`)

    // Remove the draft from workspaceState
    await this.deleteDraft(name)

    // Fire change event so tree refreshes
    this._onDidChange.fire()

    return fileUri
  }

  // -----------------------------------------------------------------------
  // Public API – combined
  // -----------------------------------------------------------------------

  /**
   * Load all walkthroughs from both sources (repo + drafts).
   * Repo walkthroughs are listed first, then drafts.
   */
  async loadAll(): Promise<StoredWalkthrough[]> {
    const [repo, drafts] = await Promise.all([
      this.loadRepoWalkthroughs(),
      this.listDrafts(),
    ])
    return [...repo, ...drafts]
  }

  // -----------------------------------------------------------------------
  // Private helpers
  // -----------------------------------------------------------------------

  /** Get the first workspace folder, or undefined. */
  private _workspaceRoot(): vscode.WorkspaceFolder | undefined {
    const folders = vscode.workspace.workspaceFolders
    return folders && folders.length > 0 ? folders[0] : undefined
  }

  /** Require the extension context (throws if init() hasn't been called). */
  private _requireContext(): vscode.ExtensionContext {
    if (!this._context) {
      throw new Error(
        "WalkthroughStore: not initialised — call init(context) from activate() first",
      )
    }
    return this._context
  }
}
