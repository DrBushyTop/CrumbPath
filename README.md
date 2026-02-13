# CrumbPath (VS Code Extension)

CrumbPath renders and navigates OpenCode-generated "walkthrough" artifacts inside VS Code.

Walkthroughs live in `.crumbpath/*.json` (canonical) with optional `.crumbpath/*.md` for humans. The extension loads JSON, shows a tree (walkthrough -> steps -> nodes), opens a viewer webview (Mermaid overview + stepper), and drives deterministic editor navigation.

## How It Works

### Walkthrough artifacts

- Source of truth: `.crumbpath/<name>.json`
- Loaded by: `WalkthroughStore` (`src/walkthrough/store.ts`)
- Validated on load (Zod): `src/walkthrough/schema.ts`, `src/walkthrough/parseWalkthrough.ts`

The JSON includes:

- `nodes[]` with `file` + `range` and/or richer `targets[]` (definition/callsite/related)
- `edges[]` between nodes (may include callsite evidence, and optional low-confidence heuristic evidence)
- `steps[]` with `title` + `narrationMd` and optional guided focus (`focus`, `substeps`)

### VS Code surfaces

- Activity Bar:
  - Container: `OpenCode`
  - View: `Walkthroughs`
  - Tree structure: walkthrough -> steps -> nodes
  - Clicking a node runs `crumbpath.revealNode` and navigates to its best target.

- Viewer Webview (`WalkthroughWebview`, `src/webview/walkthroughWebview.ts`):
  - Mermaid flowchart overview (local mermaid bundle; no CDN)
  - ASCII fallback toggle
  - Stepper (Next/Prev) showing step title + rendered narration markdown
  - Round-trip messages to the extension:
    - node click -> focus + navigate
    - edge click -> best callsite navigation
    - step change -> navigate to step focus

- Editor Guidance (`src/guidance/*`):
  - Focus decoration + subtle step decorations
  - Hover notes with step info + command links
  - CodeLens on the focus target
  - Peek step narration via `crumbpath.peekStepNotes`

### Drift + reanalysis

- Drift detection compares stored fingerprints vs current workspace (`src/walkthrough/drift.ts`).
- Reanalysis signal uses deterministic thresholds and excludes heuristic-only edges (`src/walkthrough/reanalysis.ts`).
- On viewer open, drift and reanalysis are computed once and displayed as:
  - per-node status badges
  - a persistent "reanalysis recommended" banner when triggered

### Tooling-missing / heuristic fallback

If a walkthrough contains low-confidence heuristic-only edges, the viewer shows a persistent "Heuristic analysis" banner and those edges are treated as render-only (excluded from drift/reanalysis scoring).

## Commands

All commands are registered under the `CrumbPath:` prefix:

- `crumbpath.generate`  (Generate Walkthrough)
- `crumbpath.open` (Open Walkthrough)
- `crumbpath.validateDrift` (Validate Drift)
- `crumbpath.doctor` (Doctor / diagnostics)
- `crumbpath.revealNode` (Reveal Node)
- `crumbpath.refreshWalkthroughs` (Refresh Walkthroughs)
- `crumbpath.next` / `crumbpath.prev` (Next/Previous focus target)
- `crumbpath.peekStepNotes` (Peek Step Notes)

`crumbpath.regenerateStep`, `crumbpath.publishToRepo`, and `crumbpath.exportMermaid` exist but are currently stubs.

## Settings

- `crumbpath.model` (string)
  - Optional model override for OpenCode walkthrough operations.
  - When empty, OpenCode's configured default model is used.

- `opencodeWalkthrough.followCursor` (bool, default: false)
- `opencodeWalkthrough.enableFocusPulse` (bool, default: true)
- `opencodeWalkthrough.showHoverNotes` (bool, default: true)

## OpenCode dependency

CrumbPath does not vendor OpenCode.

- If you want to use generation/regeneration flows, install `opencode` in the same environment where the VS Code extension host runs (local VS Code, remote SSH, devcontainer, etc.).
- The extension checks availability via `opencode --version`.
- `CrumbPath: Doctor` prints diagnostics, including model override configuration.

The repo also bundles a restrictive OpenCode agent config under `resources/opencode-config/`.

## Developing

### Prerequisites

- VS Code >= 1.94
- Bun
- (Optional) `opencode` on PATH

### Install

```bash
bun install
```

### Build

- One-shot build:

```bash
bun run build
```

- Watch mode:

```bash
bun run watch
```

Build output is written to `dist/` (extension entrypoint is `dist/extension.js`).

### Run the Extension Development Host

There is no required custom debug config. Typical options:

1) From VS Code: open this repo and use the built-in extension debugging workflow (Run and Debug -> "Run Extension", or press `F5` if VS Code offers it).

2) From terminal:

```bash
code --extensionDevelopmentPath="$(pwd)"
```

Then, in the launched VS Code window:

- Open a folder that contains `.crumbpath/*.json`
- Open Activity Bar -> `OpenCode` -> `Walkthroughs`
- Run `CrumbPath: Open Walkthrough`

Tip: there is a ready-made fixture workspace at `src/test/fixtures/sample-workspace/`.

## Testing

CrumbPath uses three layers of verification (see `docs/walkthrough-extension/verification-plan.md`).

- Unit tests (Vitest):

```bash
bun run test
```

- Layer 0 (fast checks: typecheck + lint + schema validation):

```bash
bun run test:layer0
```

- Layer 1 (unit test suite only):

```bash
bun run test:layer1
```

- Extension Host integration tests (Mocha inside a real VS Code instance via `@vscode/test-cli` + `@vscode/test-electron`):

```bash
bun run test:integration
```

- E2E walkthrough generation quality tests (real `opencode`, opt-in):

These tests generate walkthroughs against this repo and persist the resulting
`.json`/`.md` for review.

```bash
# required: enable networked OpenCode calls
CRUMBPATH_E2E_OPENCODE=1 \
CRUMBPATH_E2E_MODEL=azure-openai-sponsored/gpt-5.1-region \
bun run test:e2e:walkthroughs
```

Artifacts are written to `e2e-artifacts/walkthroughs/`.

Integration tests use the fixture workspace configured in `.vscode-test.mjs`:

- `src/test/fixtures/sample-workspace/`

- Full CI suite (layer0 + layer1 + layer2):

```bash
bun run test:ci
```

## Repo layout

- `src/extension.ts` - extension activation, command wiring, tree + viewer + guidance wiring
- `src/walkthrough/*` - schema/types/store/drift/reanalysis/fallback
- `src/navigator/*` - navigation + target selection
- `src/webview/*` - viewer webview implementation
- `src/guidance/*` - editor decorations, hover, codelens, peek, shared state
- `src/test/unit/*` - unit tests (Vitest)
- `src/test/integration/*` - extension host integration tests (Mocha + VS Code)
