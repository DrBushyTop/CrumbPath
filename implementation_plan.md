# Implementation Plan (VS Code Walkthrough Extension)

This is a checklist-style plan for implementing V1. JSON walkthroughs are the source of truth; Markdown is derived.

Conventions:

- Spec pointers use `path#L<line>`.
- Verification steps are required unless marked optional.

## 0) Repo + Extension Scaffold

- [x] Create a new VS Code extension project (TypeScript) in this repo (activation, build, packaging).
  - Spec: `docs/walkthrough-extension/v1-scope.md#L5` `docs/walkthrough-extension/extension-architecture.md#L43`
- [x] Add workspace settings and an extension output channel for logs.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L23`

Verification

- [x] Add `bun` scripts for build, typecheck, lint (if used), unit tests, and extension integration tests.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L31`

## 1) Walkthrough Data Model + JSON Validation

- [x] Implement TypeScript types for the walkthrough JSON schema (`nodes`, `edges`, `steps`, fingerprints, analysisContext).
  - Spec: `docs/walkthrough-extension/walkthrough-format.md#L20`
- [x] Extend the walkthrough types to support guided editor UX (backwards compatible):
  - `nodes[].targets?[]` (definition/callsite/related)
  - `nodes[].summaryMd?`
  - `steps[].focus?` + optional `steps[].substeps?[]`
  - `edges[].id?` (optional stable edge identity)
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L43`
- [x] Add JSON schema validation at load time (reject invalid walkthroughs with actionable errors).
  - Spec: `docs/walkthrough-extension/walkthrough-format.md#L20` `docs/walkthrough-extension/verification-plan.md#L35`
- [x] Update JSON schema validation to accept the new optional guided-UX fields and still accept older artifacts.
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L45`

Verification

- [x] Unit tests: invalid JSON rejected; minimal valid JSON loads.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L33`
- [x] Unit tests: artifacts with `targets/summaryMd/focus/substeps` validate and load.
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L43`

## 2) Walkthrough Store (Repo + Drafts)

- [x] Implement `WalkthroughStore` that discovers `.crumbpath/*.json` under the workspace root.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L7` `docs/walkthrough-extension/overview.md#L21`
- [x] Implement local draft storage using VS Code extension storage (workspaceState/globalState).
  - Spec: `docs/walkthrough-extension/overview.md#L28` `docs/walkthrough-extension/extension-architecture.md#L7`

Verification

- [x] Integration test: fixture workspace with `.crumbpath/*.json` appears in the extension tree.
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
- [ ] Implement webview -> extension round-trip selection messages:
  - node click -> focus node + navigate
  - edge click -> navigate to best callsite target
  - step change -> navigate to step focus target
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L184`
- [ ] Implement a stable ASCII fallback view toggle (optional for V1, but keep generator easy).
  - Spec: `docs/walkthrough-extension/walkthrough-format.md#L153` `docs/walkthrough-extension/v1-scope.md#L17`

Verification

- [ ] Extension Host integration test: open viewer renders and stepper Next/Prev updates state.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L70`
- [ ] Extension Host integration test: clicking a node/edge in the webview posts a message and triggers navigation.
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L184`

## 5) Navigator (file/range + symbol fallback)

- [x] Implement `Navigator` that opens `node.file` and reveals `node.range` (range-first).
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L16` `docs/walkthrough-extension/walkthrough-format.md#L39`
- [ ] Extend `Navigator` to navigate via `node.targets[]` when present (prefer definition for node focus; prefer callsite for edge focus).
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L48`
- [x] If `range` is stale, fall back to symbol lookup and navigate to the best match.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L17` `docs/walkthrough-extension/extension-architecture.md#L101`
- [ ] Implement deterministic Next/Prev target ordering:
  - step focus target (via `steps[].focus` if present)
  - then optional `steps[].substeps` targets
  - fallback ordering when focus/substeps missing (use `steps[].nodeIds` order + node primary target)
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L36`
- [x] Prefer VS Code language features (symbols/definitions/call hierarchy) over heuristics.
  - Spec: `docs/walkthrough-extension/overview.md#L7` `docs/walkthrough-extension/extension-architecture.md#L132`

Verification

- [x] Extension Host integration test: clicking a node opens expected file and selection.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L67`
- [ ] Unit tests: target selection logic (node primary target, edge callsite target, step focus ordering).
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L38`

## 5b) Editor Guidance (Decorations + Hover/Peek + CodeLens)

- [ ] Implement a shared guidance state store/controller that syncs:
  - Tree selection
  - Webview selection
  - Graph selection
  - Editor focus
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L20`
- [ ] Implement editor decorations:
  - focus target highlight + gutter marker
  - subtle highlights for other nodes in the active step
  - drift-aware styles for `moved/missing` (non-color cue required)
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L142`
- [ ] Implement hover notes on highlighted ranges (compact Markdown + command links).
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L156`
- [ ] Implement `Walkthrough: Peek Step Notes` command that shows `steps[].narrationMd` in a peek view.
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L165`
- [ ] Implement CodeLens on the focus node (Step indicator + Next/Prev + Open Viewer + Show In Graph).
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L169`
- [ ] Implement minimal focus pulse animation (single pulse on focus change) guarded by settings + reduced motion.
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L178`
- [ ] Add settings:
  - `opencodeWalkthrough.followCursor` (default off)
  - `opencodeWalkthrough.enableFocusPulse` (default on)
  - `opencodeWalkthrough.showHoverNotes` (default on)
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L190`

Verification

- [ ] Unit tests: decoration range computation for an active step + focus target.
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L142`
- [ ] Extension Host integration test: focus navigation applies selection and highlights (best-effort; assert via `vscode.executeHoverProvider` on focus range).
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L156`
- [ ] Extension Host integration test: `vscode.executeCodeLensProvider` returns walkthrough CodeLens on focus node.
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L169`
- [ ] Extension Host integration test: `Walkthrough: Peek Step Notes` command opens peek and includes step narration text.
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L165`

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

- [x] On activation: verify `opencode --version` works; show actionable error if missing.
  - Spec: `docs/walkthrough-extension/extension-architecture.md#L28` `docs/walkthrough-extension/opencode-integration.md#L5`
- [x] Do not vendor opencode.
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L14`
- [x] Start `opencode serve` lazily (only when walkthrough command invoked); keep alive for idle TTL; stop after idle.
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L31` `docs/walkthrough-extension/extension-architecture.md#L148`
- [x] Target workspace via `x-opencode-directory` / `?directory=`.
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L37` `docs/walkthrough-extension/extension-architecture.md#L86`
- [x] Fallback to CLI mode if server start fails.
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L19`
- [ ] Extend walkthrough generation/regeneration requests to *ask for* optional guided-UX fields when supported:
  - `nodes[].targets`, `nodes[].summaryMd`
  - `steps[].focus` and optional `steps[].substeps`
  - (optional) stable `edges[].id`
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L43`
  - Note: treat these as best-effort; extension must degrade gracefully when missing.

Verification

- [x] Implement a `Walkthrough: Doctor` command that prints:
  - opencode availability
  - server lifecycle status
  - directory routing sanity check
  - Spec: `docs/walkthrough-extension/verification-plan.md#L13`
- [ ] Integration test (fixture / stubbed OpenCode response): walkthrough JSON including `targets/focus/summaryMd` loads and navigation prefers `targets`.
  - Spec: `docs/walkthrough-extension/editor-guidance-ux.md#L48`

## 9) Security + Permissions (Walkthrough Agent)

- [x] Bundle an OpenCode config directory with a dedicated `walkthrough` agent.
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L53`
- [x] Agent permissions locked down:
  - allow edits only under `.crumbpath/**`
  - deny `bash`
  - deny `external_directory`
  - Spec: `docs/walkthrough-extension/opencode-integration.md#L71` `docs/walkthrough-extension/open-questions.md#L131`
- [x] Ensure the extension (not OpenCode) writes to VS Code extension storage.
  - Spec: `docs/walkthrough-extension/open-questions.md#L131` `docs/walkthrough-extension/opencode-integration.md#L111`

Verification

- [x] Unit test (config): ensure bundled agent config denies edits outside `.crumbpath/**`.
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

- [x] Layer 0: typecheck/lint + JSON schema validation.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L33`
- [x] Layer 1: unit tests for drift + graph invariants.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L44`
- [x] Layer 2: Extension Host integration tests using `@vscode/test-cli` + `@vscode/test-electron`.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L59`
- [x] Add fixture workspaces for tests (at least one minimal walkthrough + small code files to navigate).
  - Spec: `docs/walkthrough-extension/verification-plan.md#L59`

Optional

- [ ] Layer 3 smoke tests: Playwright Electron automation of VS Code UI for basic flows + optional screenshots.
  - Spec: `docs/walkthrough-extension/verification-plan.md#L81`
