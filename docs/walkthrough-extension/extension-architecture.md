# Extension Architecture

This describes a VS Code extension that renders and navigates OpenCode-generated walkthrough artifacts.

## Core Components

- `WalkthroughStore`
  - Loads/saves walkthroughs from:
    - repo: `walkthroughs/*.json` + `walkthroughs/*.md`
    - local drafts: `ExtensionContext.workspaceState` / `globalState`
- `WalkthroughTreeView`
  - Activity Bar tree: walkthrough -> steps -> nodes
- `WalkthroughWebview`
  - Renders Mermaid and stepper UI
  - Displays drift status and regeneration actions
- `Navigator`
  - Jumps to `file` + `range`
  - Falls back to symbol search if range is stale
- `DriftDetector`
  - Computes node status via fingerprints
  - Validates edges using evidence when needed
  - Computes a `reanalysisNeeded` signal when drift is high
- `OpenCodeBridge`
  - Invokes OpenCode CLI to generate or regenerate artifacts
  - Streams progress logs to an Output Channel
  - Prefers `opencode serve` + SDK calls; falls back to `opencode run` when needed

## OpenCode Dependency

The extension assumes `opencode` is installed on the machine where the VS Code extension host runs:

- local VS Code: install `opencode` locally
- Remote SSH / Codespaces / devcontainer: install `opencode` in that remote environment

The extension should verify availability on activation (e.g. spawn `opencode --version`) and provide an actionable error message when missing.

## OpenCode Security Defaults

- Use an extension-shipped agent (e.g. `walkthrough`) with restrictive permissions.
- Deny edits outside `walkthroughs/**`.
- Deny `bash` by default.

## Extension Contributions

Commands (proposed):

- `opencodeWalkthrough.generate` (prompt -> artifact)
- `opencodeWalkthrough.open` (open viewer)
- `opencodeWalkthrough.validateDrift` (compute drift + show report)
- `opencodeWalkthrough.regenerateStep` (targeted refresh)
- `opencodeWalkthrough.publishToRepo` (write `walkthroughs/` files)
- `opencodeWalkthrough.exportMermaid` (copy Mermaid to clipboard or file)

Views:

- Activity Bar container: `OpenCode`
- View: `Walkthroughs`

## Data Flow

1. User runs `Generate Walkthrough`.
2. OpenCodeBridge ensures OpenCode is available.
3. OpenCodeBridge starts `opencode serve` lazily (only when needed) and reuses it until idle TTL.
4. Extension targets the workspace using `directory` query param or `x-opencode-directory` header.
5. Extension invokes analysis/regeneration via the OpenCodeBridge (SDK calls).
6. OpenCode returns a JSON walkthrough artifact; the extension writes `walkthroughs/<name>.json` and generates `walkthroughs/<name>.md`.
7. Extension loads the JSON, renders overview, and creates a stepper.
8. On open, DriftDetector compares fingerprints to current workspace.
9. If drift: show badges and offer regeneration.

## OpenCode CLI Contract (Proposed)

Inputs:

- `--prompt "..."`
- `--entry <file[:line]>` (optional; multiple allowed)
- `--include`, `--exclude` globs
- `--depth <n>`
- `--output <dir>`
- `--format json+md`

Environment:

- `OPENCODE_CONFIG_DIR=<path>` to load extension-shipped agents/commands/plugins (merged with project/user config)

Workspace selection (server mode):

- pass workspace root as `?directory=<path>` or header `x-opencode-directory: <path>` (supported by the server)

Outputs:

- Writes `walkthrough.json` and `walkthrough.md` (or named files)
- Emits progress events on stdout as JSON lines (optional), e.g.

```json
{"event":"index","status":"started"}
{"event":"graph","nodes":42,"edges":68}
{"event":"done","path":"walkthroughs/login.json"}
```

## Drift Detector Implementation Notes

- Prefer cheap checks first:
  - if git is available: compare `gitHead` and file blob hashes
  - else: compare `mtime` and `textHash`
- When a node is `missing` or `moved`:
  - attempt symbol lookup using VS Code language services
  - update the in-memory range for navigation (do not rewrite the artifact unless user chooses)

## Full Re-analysis Trigger ("This Walkthrough Is Too Stale")

The extension should provide a deterministic, programmatic signal that recommends full re-analysis.

Suggested triggers (configurable), with defaults:

- Node drift ratio exceeds threshold.
  - default: `changed + missing + moved + flow_changed >= 30%` of nodes
- Broken edge trigger uses a hybrid rule (percentage + minimum count) to avoid overreacting on tiny graphs.
  - small graph default: `totalEdges < 25` and (`brokenEdges >= 2` or `brokenEdgeRatio >= 50%`)
  - normal graph default: `totalEdges >= 25` and `brokenEdges >= 5` and `brokenEdgeRatio >= 20%`
- Workspace fingerprint mismatch (git HEAD changed and many dependent files differ).
- Critical break:
  - any node tagged `entrypoint` or `db` becomes `missing`
  - any broken edge that touches a node tagged `entrypoint` or `db`

When triggered:

- show a banner in the viewer: "Walkthrough is stale; full re-analysis recommended"
- offer actions: `Full Re-analyze`, `Re-analyze Affected Steps`, `Dismiss`
- keep navigation working using best-effort symbol fallback until the user regenerates

## Language Intelligence (No Tree-sitter Requirement)

VS Code already exposes language features from installed language extensions (TypeScript/JavaScript built-in, plus any LSP-based extensions). Prefer these programmatic sources before any heuristic parsing.

Primary VS Code APIs (invoked via commands):

- `vscode.executeDocumentSymbolProvider` (find symbols + ranges)
- `vscode.executeDefinitionProvider` (jump/resolve symbol references)
- `vscode.prepareCallHierarchy` + `vscode.provideCallHierarchyOutgoingCalls` (build call edges)
- `vscode.prepareCallHierarchy` + `vscode.provideCallHierarchyIncomingCalls` (reverse edges; optional)

Fallbacks (when language features are missing/limited):

- `workspace.findTextInFiles` heuristics (imports, route handlers, SQL strings)
- git-aware fingerprints (`git hash-object`, blob ids) for drift detection

## Performance Defaults

- No always-on indexing.
- Compute drift on walkthrough open; debounce file watcher signals.
- Cache computed symbol locations per workspace session.
- Start OpenCode only when a walkthrough command runs; stop after idle.

## Model Selection

Defaults:

- Use the user's configured OpenCode default model (from merged config).

Optional override:

- Extension setting can specify a model for walkthrough analysis (e.g. `provider/model`).
- When set, pass the model per-request (do not rewrite user config files).

## Workspace Root

Assumption: the walkthrough "root" is the VS Code window workspace root (the folder the user opened).

- In multi-root workspaces, treat the first workspace folder as the root unless the user explicitly selects another folder.
