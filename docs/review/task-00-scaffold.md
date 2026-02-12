# Task 00 — Repo + Extension Scaffold

**Reviewed:** 2026-02-12
**Status:** ✅ Implemented

---

## Plan Items

### 0.1 — VS Code Extension Project (TypeScript): Activation, Build, Packaging

**Status:** Implemented

**Spec refs:**
- `docs/walkthrough-extension/v1-scope.md#L5` — "Generate walkthrough from prompt via OpenCode CLI" (requires an extension project)
- `docs/walkthrough-extension/extension-architecture.md#L43` — Extension Contributions (commands, views)

**Evidence:**

| Check | Result | File/Location |
|-------|--------|---------------|
| `package.json` exists with VS Code extension fields | ✅ | `package.json` — `engines.vscode: "^1.94.0"`, `main: "./dist/extension.js"`, `activationEvents`, `contributes` |
| `src/extension.ts` exports `activate()` and `deactivate()` | ✅ | `src/extension.ts:79` (`activate`), `src/extension.ts:364` (`deactivate`) |
| TypeScript strict mode | ✅ | `tsconfig.json` — `"strict": true` |
| esbuild bundles to `dist/extension.js` (CJS, `vscode` external) | ✅ | `esbuild.js:29-41` — `format: "cjs"`, `external: ["vscode"]`, `outfile: "dist/extension.js"` |
| `.vscodeignore` excludes dev-only files | ✅ | `.vscodeignore` — excludes `src/`, `out/`, `node_modules/`, `docs/`, `*.md`, `*.ts`, etc.; preserves `dist/**` and `resources/**` |
| Packaging script (`vscode:prepublish`) | ✅ | `package.json:150` — `"vscode:prepublish": "bun run package"` which runs `typecheck + build:production` |
| `@vscode/vsce` in devDependencies | ✅ | `package.json:159` — `"@vscode/vsce": "^3.3.2"` |
| Launch configs for Extension Development Host | ✅ | `.vscode/launch.json` — 3 configs (plain, fixture workspace, promptable workspace) |
| Pre-launch build task | ✅ | `.vscode/tasks.json` — `CrumbPath: build` runs `bun run build` |
| Activation events cover commands + tree view | ✅ | `package.json:14-23` — `onCommand` for 8 commands + `onView:crumbpath.walkthroughs` |
| Activity Bar container + Walkthroughs view contributed | ✅ | `package.json:27-42` — `viewsContainers.activitybar` id `crumbpath` titled "OpenCode"; `views.crumbpath` view `crumbpath.walkthroughs` |
| 12 commands contributed | ✅ | `package.json:44-93` — generate, open, validateDrift, regenerateStep, publishToRepo, exportMermaid, doctor, revealNode, refreshWalkthroughs, next, prev, peekStepNotes |
| Configuration properties contributed | ✅ | `package.json:95-122` — `crumbpath.model`, `opencodeWalkthrough.followCursor/enableFocusPulse/showHoverNotes` |

**Gaps:** None.

**Notes:**
- The spec (`extension-architecture.md#L43`) uses the `opencodeWalkthrough.` command prefix, but implementation uses `crumbpath.` — this is a deliberate rename and is consistent throughout the codebase and plan. Not a gap.
- The contributed commands go beyond the 6 proposed in the spec (adding `doctor`, `revealNode`, `refreshWalkthroughs`, `next`, `prev`, `peekStepNotes`). These are additive.

---

### 0.2 — Workspace Settings + Extension Output Channel for Logs

**Status:** Implemented

**Spec refs:**
- `docs/walkthrough-extension/extension-architecture.md#L23` — "Streams progress logs to an Output Channel"

**Evidence:**

| Check | Result | File/Location |
|-------|--------|---------------|
| Shared output channel created in `activate()` | ✅ | `src/log.ts:14-18` — `initLogChannel()` creates `"CrumbPath"` channel via `vscode.window.createOutputChannel()` |
| Channel registered for disposal | ✅ | `src/extension.ts:81-82` — `context.subscriptions.push(output)` |
| Structured logging helpers (info/warn/error + timestamps) | ✅ | `src/log.ts:22-34` — `logInfo()`, `logWarn()`, `logError()` with `[LEVEL timestamp]` format |
| Additional purpose-specific channels | ✅ | `src/extension.ts` creates `"CrumbPath Drift Report"` channel; `src/opencode/doctor.ts` creates `"CrumbPath Doctor"` channel |
| Workspace settings file (`.vscode/settings.json`) | ✅ | `.vscode/settings.json` — bun package manager, file/search/watcher excludes, TypeScript SDK, editor defaults |
| Bun configured as package manager | ✅ | `.vscode/settings.json:3-4` — `"npm.packageManager": "bun"`, `"task.packageManager": "bun"` |
| TypeScript SDK set to workspace node_modules | ✅ | `.vscode/settings.json:27` — `"typescript.tsdk": "node_modules/typescript/lib"` |

**Gaps:** None.

---

### 0.3 (Verification) — Bun Scripts for Build, Typecheck, Lint, Unit Tests, Integration Tests

**Status:** Implemented

**Spec refs:**
- `docs/walkthrough-extension/verification-plan.md#L31` — Layer 0 (typecheck, lint, schema validation) + Layer 1 (unit tests) + Layer 2 (extension host integration tests)

**Evidence:**

| Script | Command | Uses Bun? | File/Location |
|--------|---------|-----------|---------------|
| `build` | `bun esbuild.js` | ✅ | `package.json:135` |
| `build:production` | `bun esbuild.js --production` | ✅ | `package.json:136` |
| `watch` | `bun esbuild.js --watch` | ✅ | `package.json:137` |
| `typecheck` | `tsc --noEmit && tsc -p tsconfig.test.json --noEmit` | ✅ (via bun run) | `package.json:138` |
| `lint` | `oxlint src/` | ✅ (via bun run) | `package.json:139` |
| `validate:schema` | `bun scripts/validate-schema.ts ...` | ✅ | `package.json:140` |
| `test` (unit, Layer 1) | `vitest run` | ✅ (via bun run) | `package.json:141` |
| `test:watch` | `vitest` | ✅ (via bun run) | `package.json:142` |
| `test:layer0` | `typecheck + lint + validate:schema` | ✅ | `package.json:143` |
| `test:layer1` | `vitest run` | ✅ | `package.json:144` |
| `compile-tests` | `tsc -p tsconfig.test.json` | ✅ | `package.json:145` |
| `test:integration` (Layer 2) | `build + compile-tests + vscode-test` | ✅ | `package.json:146` |
| `test:layer2` | `test:integration` | ✅ | `package.json:147` |
| `test:ci` | `layer0 + layer1 + layer2` | ✅ | `package.json:148` |
| `package` | `typecheck + build:production` | ✅ | `package.json:149` |
| `vscode:prepublish` | `bun run package` | ✅ | `package.json:150` |

**Supporting configs:**

| Config | Purpose | File |
|--------|---------|------|
| `vitest.config.ts` | Unit test runner with vscode mock alias | `vitest.config.ts` — includes `src/test/unit/**/*.test.ts`, aliases `vscode` to mock |
| `.vscode-test.mjs` | Integration test runner config | `.vscode-test.mjs` — runs `out/src/test/integration/**/*.test.js`, uses fixture workspace |
| `tsconfig.json` | Main build config (excludes `src/test`) | `tsconfig.json` |
| `tsconfig.test.json` | Test compilation (excludes unit tests, compiles integration) | `tsconfig.test.json` |
| `.oxlintrc.json` | Linter config (typescript + import plugins, ignores build output) | `.oxlintrc.json` |
| `scripts/validate-schema.ts` | Layer 0 JSON schema validation CLI | `scripts/validate-schema.ts` |

**Test tooling dependencies:**

| Package | Version | Purpose |
|---------|---------|---------|
| `vitest` | `^4.0.18` | Unit tests (Layer 1) |
| `@vscode/test-cli` | `^0.0.11` | Integration test runner (Layer 2) |
| `@vscode/test-electron` | `^2.5.2` | VS Code host for integration tests |
| `mocha` | `^11.7.5` | Integration test framework |
| `oxlint` | `^1.46.0` | Fast linter (Layer 0) |

**Gaps:** None.

**Notes:**
- The verification plan mentions 3 test layers (0, 1, 2) plus an optional Layer 3 (Playwright). All layers 0–2 have corresponding scripts. Layer 3 is explicitly not implemented (per the plan, marked optional/out-of-scope for V1).
- Two separate tsconfigs cleanly separate production code from test code: `tsconfig.json` (no tests) for build, `tsconfig.test.json` (integration tests) for `compile-tests`. Unit tests run via vitest directly (no tsc needed).

---

## Summary

| Sub-item | Status |
|----------|--------|
| 0.1 — Extension project (activation, build, packaging) | ✅ Implemented |
| 0.2 — Workspace settings + output channel | ✅ Implemented |
| 0.3 — Bun scripts (build, typecheck, lint, test, integration) | ✅ Implemented |

**Overall Status: ✅ Implemented** — All three plan items for Task 0 are fully realized. No gaps found. The scaffold is complete, well-structured, and aligns with the specs.
