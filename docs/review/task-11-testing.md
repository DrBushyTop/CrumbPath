# Task 11 — Testing Infrastructure

**Reviewer:** claude-opus-4.6 (automated)
**Date:** 2026-02-12
**Status:** PASS

---

## Scope (from `implementation_plan.md` section 11, lines 245-259)

1. **Layer 0:** typecheck/lint + JSON schema validation.
2. **Layer 1:** unit tests for drift + graph invariants.
3. **Layer 2:** Extension Host integration tests using `@vscode/test-cli` + `@vscode/test-electron`.
4. **Layer 3 (optional):** Playwright Electron automation smoke tests.
5. **Fixture workspaces** for tests (at least one minimal walkthrough + small code files to navigate).

---

## Evidence

### 1. Bun scripts — build / typecheck / test

All required scripts are present in `package.json:134-151`:

| Script | Command | Layer | File:Line |
|---|---|---|---|
| `build` | `bun esbuild.js` | — | `package.json:135` |
| `build:production` | `bun esbuild.js --production` | — | `package.json:136` |
| `typecheck` | `tsc --noEmit && tsc -p tsconfig.test.json --noEmit` | L0 | `package.json:138` |
| `lint` | `oxlint src/` | L0 | `package.json:139` |
| `validate:schema` | `bun scripts/validate-schema.ts src/test/fixtures/**/.crumbpath/*.json` | L0 | `package.json:140` |
| `test` | `vitest run` | L1 | `package.json:141` |
| `test:watch` | `vitest` | L1 | `package.json:142` |
| `test:layer0` | `bun run typecheck && bun run lint && bun run validate:schema` | L0 | `package.json:143` |
| `test:layer1` | `vitest run` | L1 | `package.json:144` |
| `compile-tests` | `tsc -p tsconfig.test.json` | L2 | `package.json:145` |
| `test:integration` | `bun run build && bun run compile-tests && vscode-test` | L2 | `package.json:146` |
| `test:layer2` | `bun run test:integration` | L2 | `package.json:147` |
| `test:ci` | `bun run test:layer0 && bun run test:layer1 && bun run test:layer2` | All | `package.json:148` |

The layered script structure (`test:layer0` / `test:layer1` / `test:layer2` / `test:ci`) directly mirrors the verification plan's three-layer model.

**Schema validation CLI:** `scripts/validate-schema.ts` (63 lines) uses `parseWalkthroughJson` with Zod, reports per-file pass/fail with actionable error paths, and exits with code 0/1/2.

**Verdict:** All required build/typecheck/test scripts exist and follow the layered architecture.

### 2. Layer 0 — typecheck / lint / schema validation

| Check | Tool | Evidence |
|---|---|---|
| Typecheck (extension) | `tsc --noEmit` against `tsconfig.json` | `package.json:138` (first half of `typecheck` script) |
| Typecheck (tests) | `tsc -p tsconfig.test.json --noEmit` | `package.json:138` (second half); `tsconfig.test.json` excludes `src/test/unit` (vitest handles those), compiles integration tests to `out/` |
| Lint | `oxlint src/` (oxlint `^1.46.0`) | `package.json:139`, `package.json:162` |
| Schema validation (CLI) | `bun scripts/validate-schema.ts` | `package.json:140`, `scripts/validate-schema.ts:1-63` |
| Schema validation (unit) | `fixtureValidation.test.ts` discovers + validates all `.crumbpath/*.json` fixtures via Zod | `src/test/unit/fixtureValidation.test.ts:16-64` |

**Verdict:** Layer 0 is complete.

### 3. Layer 1 — unit tests for drift, graph invariants, and schema validation

#### 3a. Drift detection

Two test files provide extensive coverage of all five drift statuses (`unchanged`, `changed`, `moved`, `missing`, `flow_changed`):

| File | What it tests | Key assertions |
|---|---|---|
| `src/test/unit/drift.test.ts` | Pure-function tests of `computeNodeDrift()` and `detectFlowChanges()` with injected `ReadFileFn` stubs (no filesystem) | All 5 statuses verified across ~15 test cases; uses `stableHash` for fingerprint simulation |
| `src/test/unit/driftIntegration.test.ts` | End-to-end drift against real filesystem (temp copies of fixture workspace) | Pristine→unchanged, deletion→missing, modification→changed, rename→missing, whitespace-only→unchanged, reanalysis thresholds, critical breaks, moved detection, flow_changed, edge-heavy reanalysis |

Supporting unit tests:
- `src/test/unit/hash.test.ts` — `stableHash` determinism
- `src/test/unit/reanalysis.test.ts` — `computeReanalysisSignal` thresholds and triggers

#### 3b. Graph invariants

`src/test/unit/graphInvariants.test.ts` (91 lines) loads the fixture walkthrough and asserts:

| Invariant | Lines |
|---|---|
| All node IDs unique | `graphInvariants.test.ts:34-38` |
| All step IDs unique | `graphInvariants.test.ts:40-44` |
| Every edge references existing node IDs | `graphInvariants.test.ts:46-53` |
| Every step references existing node IDs | `graphInvariants.test.ts:55-63` |
| At least one node and one step | `graphInvariants.test.ts:65-69` |
| Edge evidence callsite references repo-relative files | `graphInvariants.test.ts:71-80` |
| `graphStats` (if present) match actual counts | `graphInvariants.test.ts:82-89` |

#### 3c. Schema validation (unit)

| File | Coverage |
|---|---|
| `src/test/unit/parseWalkthrough.test.ts` | Comprehensive tests (~700 lines): valid minimal/fully-populated inputs, rejects invalid structures, type checking, enum validation, error message quality, guided-UX fields (`targets`, `summaryMd`, `focus`, `substeps`), backwards compatibility |
| `src/test/unit/fixtureValidation.test.ts` | Discovers all `.crumbpath/*.json` under fixtures and validates each via `parseWalkthroughJson` |

#### 3d. Full unit test suite (21 test files)

All 21 unit test files under `src/test/unit/`:

| File | Coverage area |
|---|---|
| `decorations.test.ts` | Decoration range computation (§5b) |
| `drift.test.ts` | Drift status detection (§6) |
| `driftIntegration.test.ts` | Drift with real filesystem I/O (§6) |
| `extension.test.ts` | Extension activation unit stubs |
| `fallback.test.ts` | Heuristic fallback logic (§7) |
| `fixtureValidation.test.ts` | Fixture JSON schema validation (§11/L0) |
| `graphInvariants.test.ts` | Graph structural invariants (§11/L1) |
| `guidanceController.test.ts` | Guidance state synchronisation (§5b) |
| `hash.test.ts` | Stable hashing (§6) |
| `mermaidGraph.test.ts` | Mermaid flowchart + ASCII fallback generation (§4) |
| `navigator.test.ts` | Navigation / target selection logic (§5) |
| `opencode-bridge.test.ts` | OpenCode bridge (§8) |
| `opencode-doctor.test.ts` | Doctor command output (§8) |
| `opencodePermissions.test.ts` | Agent permission lockdown (§9) |
| `parseWalkthrough.test.ts` | Zod schema validation (§1) |
| `reanalysis.test.ts` | Reanalysis signal computation (§6) |
| `renderMarkdown.test.ts` | Markdown rendering (§4) |
| `store.test.ts` | WalkthroughStore discovery + drafts (§2) |
| `targets.test.ts` | Target selection logic (§5) |
| `treeView.test.ts` | Tree data provider (§3) |
| `walkthroughWebview.test.ts` | Webview panel (§4) |

**Vitest configuration:** `vitest.config.ts` runs tests in `node` environment, includes `src/test/unit/**/*.test.ts`, and aliases `vscode` to `src/test/unit/__mocks__/vscode.ts` (comprehensive VS Code API mock with stub state helpers).

**Verdict:** Layer 1 is complete with thorough coverage of drift, graph invariants, and schema validation.

### 4. Layer 2 — Extension Host integration tests

#### 4a. Dependencies

| Package | Version | File:Line |
|---|---|---|
| `@vscode/test-cli` | `^0.0.11` | `package.json:157` |
| `@vscode/test-electron` | `^2.5.2` | `package.json:158` |
| `mocha` | `^11.7.5` | `package.json:161` |
| `@types/mocha` | `^10.0.10` | `package.json:154` |

#### 4b. Runner configuration

`.vscode-test.mjs` (root):
```js
import { defineConfig } from "@vscode/test-cli"
export default defineConfig({
  files: "out/src/test/integration/**/*.test.js",
  workspaceFolder: "src/test/fixtures/sample-workspace",
  mocha: { timeout: 20_000 },
})
```

Test compilation: `tsconfig.test.json` compiles `src/**/*.ts` (excluding `src/test/unit`) to `out/` with `rootDir: "."`, producing `out/src/test/integration/**/*.test.js` as expected by `.vscode-test.mjs`.

#### 4c. Integration test files (8 suites)

All files use Mocha `suite`/`test` and import `vscode` directly (real Extension Development Host):

| File | What it tests | Key assertions |
|---|---|---|
| `extension.test.ts` | Activation, command registration | `ext.isActive`, `vscode.commands.getCommands()` includes expected commands |
| `commands.test.ts` | Command execution (open, validateDrift, doctor) | `executeCommand` succeeds, validateDrift returns structured `ValidateDriftResult[]` |
| `webview.test.ts` | Webview viewer lifecycle | Panel opens, HTML contains Mermaid script + CSP, message types exist |
| `treeView.test.ts` | TreeView data provider | Tree shows walkthroughs, steps, nodes from fixture JSON |
| `navigator.test.ts` | File/range navigation | Clicking node opens correct file, reveals correct range |
| `store.test.ts` | WalkthroughStore in extension host | `.crumbpath/*.json` discovered from fixture workspace |
| `fallback.test.ts` | Heuristic fallback mode | Banner + confidence flags when tooling absent |
| `guidedUx.test.ts` | Guided UX (decorations, CodeLens, peek, focus) | CodeLens on focus node, hover provider, peek step notes command |

#### 4d. Pipeline

The `test:integration` script (`package.json:146`) executes:
1. `bun run build` — bundles extension via esbuild to `dist/extension.js`
2. `bun run compile-tests` — compiles integration tests via `tsc -p tsconfig.test.json` to `out/`
3. `vscode-test` — launches Extension Development Host with Mocha runner

**Verdict:** Layer 2 is complete. All required infrastructure (`@vscode/test-cli`, `@vscode/test-electron`, `.vscode-test.mjs`, Mocha suites, compilation pipeline) is in place with 8 integration test files covering activation, commands, tree view, webview, navigation, store, fallback, and guided UX.

### 5. Fixture workspaces

#### 5a. Primary fixture: `src/test/fixtures/sample-workspace/`

| File | Purpose |
|---|---|
| `.crumbpath/minimal.json` | Minimal walkthrough (2 nodes, 1 edge, 2 steps) with fingerprints and `analysisContext.graphStats` |
| `.crumbpath/guided.json` | Walkthrough with guided-UX fields (`targets`, `summaryMd`, `focus`, `substeps`) |
| `.crumbpath/heuristic.json` | Walkthrough with heuristic/low-confidence edges for fallback testing |
| `src/greeter.ts` | Small TypeScript source (functions `greet` and `formatName`) whose ranges match `minimal.json` node ranges |

This fixture is used by:
- `.vscode-test.mjs:5` as the `workspaceFolder` for integration tests
- `graphInvariants.test.ts:19` for graph invariant assertions
- `driftIntegration.test.ts:35-39` for real-filesystem drift tests (copied to temp dir)
- `fixtureValidation.test.ts:16` for schema validation of all `.crumbpath/*.json` files

#### 5b. Secondary fixture: `src/test/fixtures/workspace/`

Contains `src/example.ts` — a simpler fixture for additional test scenarios.

**Verdict:** Fixture workspaces are complete. The primary fixture includes a minimal walkthrough JSON, guided-UX variant, heuristic variant, and matching source files. The fixture is actively used by both unit and integration tests.

### 6. Layer 3 (optional) — Playwright Electron automation

Not implemented. No Playwright dependencies, configuration, or test files exist in the repository. The implementation plan marks this as optional (`[ ]`), so this is expected.

---

## Gaps

| # | Severity | Description |
|---|---|---|
| 1 | Informational | Layer 3 (Playwright Electron smoke tests) is not implemented. Marked optional in the plan (`implementation_plan.md:258`). No action required for V1. |
| 2 | Informational | The `workspace/` fixture directory (`src/test/fixtures/workspace/src/example.ts`) contains only a source file with no `.crumbpath/` directory — it serves as an auxiliary fixture rather than a standalone walkthrough workspace. Not a gap, but noted for completeness. |

---

## Notes

- The three-layer test architecture is clean and well-separated: vitest (unit, Node environment, mock vscode) vs Mocha via `@vscode/test-cli` (integration, real Extension Development Host). The `tsconfig.test.json` excludes `src/test/unit` so only integration tests compile to `out/` for the vscode-test runner, while vitest handles unit tests directly from TypeScript.
- The `test:ci` script composes all three layers in order (`layer0 → layer1 → layer2`), providing a single command for full verification.
- The vscode mock (`src/test/unit/__mocks__/vscode.ts`) is comprehensive and includes state-control helpers (`_setFsReadDirectoryHandler`, `_setCommandResult`, `_resetMockState`, etc.), enabling deep unit testing of extension logic without an Extension Development Host.
- The `validate:schema` script and `fixtureValidation.test.ts` provide overlapping but complementary schema validation: the script for CLI/CI use, the test for vitest integration and regression.
- All four `implementation_plan.md` section 11 checkboxes (`[x]`) are justified by the evidence above. The single unchecked item (Layer 3) is explicitly marked optional.
