# Implementation Plan (VS Code Walkthrough Extension)

This is a checklist-style plan for implementing V1. JSON walkthroughs are the source of truth; Markdown is derived.

Conventions:

- Spec pointers use `path#L<line>`.
- Verification steps are required unless marked optional.

## 0) Repo + Extension Scaffold

- [ ] Create a new VS Code extension project (TypeScript) in this repo (activation, build, packaging).
  - Spec: `docs/walkthrough-extension/v1-scope.md#L5` `docs/walkthrough-extension/extension-architecture.md#L43`
- [ ] Add workspace settings and an extension output channel for logs.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L23`

Verification

- [ ] Add `bun` scripts for build, typecheck, lint (if used), unit tests, and extension integration tests.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L31`

## 1) Walkthrough Data Model + JSON Validation

- [ ] Implement TypeScript types for the walkthrough JSON schema (`nodes`, `edges`, `steps`, fingerprints, analysisContext).
  - Spec: `docs/walkthrough-extension/walkthrough-format.md#L20`
- [ ] Add JSON schema validation at load time (reject invalid walkthroughs with actionable errors).
  - Spec: `docs/walkthrough-extension/walkthrough-format.md#L20` `docs/walkthrough-extension/verification-plan.md#L35`

Verification

- [ ] Unit tests: invalid JSON rejected; minimal valid JSON loads.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L33`

## 2) Walkthrough Store (Repo + Drafts)

- [ ] Implement `WalkthroughStore` that discovers `walkthroughs/*.json` under the workspace root.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L7` `docs/walkthrough-extension/overview.md#L21`
- [ ] Implement local draft storage using VS Code extension storage (workspaceState/globalState).
  - Spec: `docs/walkthrough-extension/overview.md#L28` `docs/walkthrough-extension/extension-architecture.md#L7`

Verification

- [ ] Integration test: fixture workspace with `walkthroughs/*.json` appears in the extension tree.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L59`

## 3) Tree View (Activity Bar)

- [ ] Contribute Activity Bar container `OpenCode` and a TreeView `Walkthroughs`.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L54`
- [ ] Tree structure: walkthrough -> steps -> nodes; clicking nodes triggers navigation.
  - Spec: `docs/walkthrough-extension/overview.md#L30`

Verification

- [ ] Extension Host integration test: TreeView shows walkthrough, steps, nodes from fixture JSON.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L63`

## 4) Walkthrough Viewer Webview (Mermaid + Stepper)

- [ ] Implement `WalkthroughWebview` panel.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L13`
- [ ] Render a Mermaid flowchart overview from graph nodes/edges (local assets; no remote CDN).
  - Spec: `docs/walkthrough-extension/walkthrough-format.md#L104` `docs/walkthrough-extension/v1-scope.md#L10`
- [ ] Implement stepper UI (Next/Prev) showing `steps[].title` and `steps[].narrationMd`.
  - Spec: `docs/walkthrough-extension/v1-scope.md#L11`
- [ ] Implement a stable ASCII fallback view toggle (optional for V1, but keep generator easy).
  - Spec: `docs/walkthrough-extension/walkthrough-format.md#L153` `docs/walkthrough-extension/v1-scope.md#L17`

Verification

- [ ] Extension Host integration test: open viewer renders and stepper Next/Prev updates state.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L70`

## 5) Navigator (file/range + symbol fallback)

- [ ] Implement `Navigator` that opens `node.file` and reveals `node.range` (range-first).
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L16` `docs/walkthrough-extension/walkthrough-format.md#L39`
- [ ] If `range` is stale, fall back to symbol lookup and navigate to the best match.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L17` `docs/walkthrough-extension/extension-architecture.md#L101`
- [ ] Prefer VS Code language features (symbols/definitions/call hierarchy) over heuristics.
  - Spec: `docs/walkthrough-extension/overview.md#L7` `docs/walkthrough-extension/extension-architecture.md#L132`

Verification

- [ ] Extension Host integration test: clicking a node opens expected file and selection.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L67`

## 6) Drift Detector (+ Full Re-analysis Signal)

- [ ] Implement drift statuses: `unchanged`, `changed`, `moved`, `missing`, `flow_changed`.
  - Spec: `docs/walkthrough-extension/walkthrough-format.md#L63`
- [ ] Compute drift on walkthrough open and display in viewer.
  - Spec: `docs/walkthrough-extension/overview.md#L42`
- [ ] Implement full re-analysis recommendation triggers (defaults):
  - node drift ratio >= 30%
  - broken edge hybrid rule (small vs normal graph)
  - critical break: tags `entrypoint`/`db`
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L110` `docs/walkthrough-extension/analysis-pipeline.md#L113`

Verification

- [ ] Unit tests: drift scoring + hybrid broken-edge thresholds + critical break behavior.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L44`
- [ ] Extension Host integration test: mutate fixture workspace and assert drift report matches rename/move/delete.
  - Spec: `docs/walkthrough-extension/v1-scope.md#L29` `docs/walkthrough-extension/verification-plan.md#L74`

## 7) Tooling-Missing Fallback (A2/B1/C1)

- [ ] Detect when language services are unavailable for required features (symbols/definitions/call hierarchy).
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L132` `docs/walkthrough-extension/analysis-pipeline.md#L105`
- [ ] Allow heuristic edges with evidence and `confidence: low`.
  - Spec: `docs/walkthrough-extension/open-questions.md#L114` `docs/walkthrough-extension/verification-plan.md#L99`
- [ ] Render-only rule: heuristic edges do not affect drift scoring or reanalysis triggers.
  - Spec: `docs/walkthrough-extension/open-questions.md#L114` `docs/walkthrough-extension/verification-plan.md#L103`
- [ ] Viewer shows persistent "Heuristic analysis" banner when in fallback mode.
  - Spec: `docs/walkthrough-extension/open-questions.md#L114` `docs/walkthrough-extension/verification-plan.md#L103`

Verification

- [ ] Extension Host integration test: run with tooling intentionally absent/stubbed and assert banner + heuristic flags.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L99`

## 8) OpenCode Bridge (user-installed dependency, lazy server)

- [ ] On activation: verify `opencode --version` works; show actionable error if missing.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L28` `docs/walkthrough-extension/opencode-integration.md#L5`
- [ ] Do not vendor opencode.
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L14`
- [ ] Start `opencode serve` lazily (only when walkthrough command invoked); keep alive for idle TTL; stop after idle.
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L31` `docs/walkthrough-extension/extension-architecture.md#L148`
- [ ] Target workspace via `x-opencode-directory` / `?directory=`.
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L37` `docs/walkthrough-extension/extension-architecture.md#L86`
- [ ] Fallback to CLI mode if server start fails.
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L19`

Verification

- [ ] Implement a `Walkthrough: Doctor` command that prints:
  - opencode availability
  - server lifecycle status
  - directory routing sanity check
  - Spec: `docs/walkthrough-extension/verification-plan.md#L13`

## 9) Security + Permissions (Walkthrough Agent)

- [ ] Bundle an OpenCode config directory with a dedicated `walkthrough` agent.
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L53`
- [ ] Agent permissions locked down:
  - allow edits only under `walkthroughs/**`
  - deny `bash`
  - deny `external_directory`
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L71` `docs/walkthrough-extension/open-questions.md#L131`
- [ ] Ensure the extension (not OpenCode) writes to VS Code extension storage.
  - Spec: `docs/walkthrough-extension/open-questions.md#L131` `docs/walkthrough-extension/opencode-integration.md#L111`

Verification

- [ ] Unit test (config): ensure bundled agent config denies edits outside `walkthroughs/**`.
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L71`

## 10) Commands + Settings

- [ ] Implement commands (minimum): generate/open/validate drift; regeneration/publish/export can be stubbed.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L45`
- [ ] Add extension setting for model override: default uses user's OpenCode default; override passes model per request.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L155` `docs/walkthrough-extension/opencode-integration.md#L113`

Verification

- [ ] Extension Host integration test: commands register and execute.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L65`

## 11) Testing Infrastructure (Required)

- [ ] Layer 0: typecheck/lint + JSON schema validation.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L33`
- [ ] Layer 1: unit tests for drift + graph invariants.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L44`
- [ ] Layer 2: Extension Host integration tests using `@vscode/test-cli` + `@vscode/test-electron`.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L59`
- [ ] Add fixture workspaces for tests (at least one minimal walkthrough + small code files to navigate).
  - Spec: `docs/walkthrough-extension/verification-plan.md#L59`

Optional

- [ ] Layer 3 smoke tests: Playwright Electron automation of VS Code UI for basic flows + optional screenshots.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L81`
