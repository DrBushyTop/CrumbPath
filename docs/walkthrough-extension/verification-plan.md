# Verification Plan

This project needs two kinds of verification:

1) deterministic verification (unit/integration tests, schema checks)
2) "eyes" verification (the extension UI behaves correctly in a real VS Code window)

The goal is that an AI agent can verify each step using programmatic checks first, and only use UI automation when necessary.

## "Eyes" On a Running VS Code Extension

Playwright/Chrome MCP servers automate *browsers*, not the VS Code desktop window. For VS Code UI, use one of these:

Recommended (V1):

- VS Code Extension Host integration tests using `@vscode/test-cli` + `@vscode/test-electron`.
  - These tests run inside a real VS Code instance and can directly inspect VS Code API state (tree data providers, opened editors, executed commands, message passing to/from webviews).
  - This is the primary "eyes" mechanism: state assertions are stronger and less flaky than pixel/screenshot checks.

Optional (UI driving / visual proof):

- Playwright *Electron* automation that launches VS Code and drives the workbench UI.
  - Use Playwright's Electron support (`electron.launch(...)`) to control VS Code's windows and take screenshots.
  - There are also community test runners that combine `@vscode/test-electron` with Playwright (for example `@mshanemc/vscode-test-playwright`).
  - Use this for smoke tests only (open view, click a node, ensure webview renders) and for occasional screenshot evidence.

Not recommended for gating (too flaky):

- OS-level "computer use" automation for the VS Code desktop.

## Test Layers (What Verifies What)

### Layer 0: Static / Fast

- Typecheck / lint (extension + webview bundle).
- JSON schema validation for `walkthroughs/<name>.json`.
- Mermaid generation sanity checks (no duplicate node IDs, valid basic syntax patterns).

Agent verification:

- run typecheck and unit test scripts
- validate produced walkthrough JSON against schema

### Layer 1: Pure Unit Tests (Node)

Focus: deterministic transforms and invariants.

- Inventory detection (given fixture repo structure -> expected inventory output)
- Graph builder invariants:
  - `calls` edges always include evidence (range or symbol resolution)
  - heuristic edges always include `confidence: low` + evidence snippet/grep match
- Markdown generator is a pure function of JSON (stable output)

Agent verification:

- run unit tests
- snapshot tests for fixtures (inventory, graph, markdown)

### Layer 2: Extension Host Integration Tests (VS Code)

Focus: "eyes" through VS Code APIs.

Use `@vscode/test-cli` + `@vscode/test-electron` to launch an Extension Development Host and assert:

- commands register and execute (`Generate Walkthrough`, `Open Walkthrough`, `Validate Drift`)
- TreeView contents match expected walkthrough steps/nodes
- navigation works:
  - selecting a node opens correct file
  - reveals the correct range (or symbol fallback if range stale)
- webview wiring works:
  - viewer panel opens
  - webview posts a "ready/rendered" message
  - stepper actions send/receive messages correctly
- drift detector results for controlled mutations of fixture workspaces

Agent verification:

- run `vscode-test` (Mocha) suite
- read test output and only treat failures as blocking

### Layer 3: Optional UI Automation (VS Code Workbench)

Focus: drive the UI like a user and optionally capture screenshots.

Approach:

- Launch VS Code with the extension installed in dev mode.
- Use Playwright Electron automation to:
  - open the Walkthrough view
  - click a walkthrough step
  - verify the expected editor tab becomes active
  - (optional) capture a screenshot for human review

Agent verification:

- run a small smoke test suite (kept minimal)
- store screenshots/traces as artifacts (best-effort; not required for every change)

## Tooling-Missing Fallback Verification (A2/B1/C1)

When language services are missing (e.g. C# or Go tooling not installed), we fall back automatically to heuristic graph generation.

Verification rules:

- heuristic edges must be labeled low-confidence and must include evidence
- heuristic edges are render-only (excluded from drift scoring and reanalysis triggers)
- the viewer shows a persistent "Heuristic analysis" banner

Agent verification:

- run integration test suite with tooling intentionally absent (or stubbed) and assert the banner + flags

## OpenCode Integration Verification

We depend on user-installed `opencode`.

Checks:

- `opencode --version` works
- `opencode serve` can start lazily when a walkthrough command runs
- SDK requests target the correct workspace via `x-opencode-directory` / `?directory=`

Agent verification:

- run an extension "doctor" command (to be implemented) that prints:
  - opencode availability
  - server start/stop status
  - directory routing test against a known fixture file
