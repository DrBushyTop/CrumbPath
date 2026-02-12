# Task 08 Review: OpenCode Bridge

**Plan reference:** `implementation_plan.md` lines 187-214  
**Date:** 2026-02-12  
**Reviewer:** automated code review pass (read-only)  
**Last updated:** 2026-02-12 — generation pipeline wired

---

## Summary Verdict

All plan checklist items are marked `[x]`. The bridge infrastructure
(availability check, lazy server lifecycle, TTL, directory targeting,
CLI fallback, guided-UX field request, Doctor command) is **fully
implemented and tested**. The end-to-end walkthrough **generation
pipeline is now wired**: `crumbpath.generate` prompts the user for
description, name, and save target, then runs OpenCode via `opencode run`
with the `walkthrough` agent, parses the output, saves it, refreshes
the tree, and opens the walkthrough in the viewer.

---

## Item-by-Item Status

### 8.1 `opencode --version` activation check

| Aspect | Status |
|--------|--------|
| Implementation | `bridge.ts:137-153` `_execVersion()` calls `execFile("opencode", ["--version"])` with 5 s timeout; trims stdout |
| Activation wiring | `extension.ts:96` calls `checkOpenCodeAvailability(bridge)` on activate (non-blocking `void`) |
| Actionable error | `extension.ts` shows VS Code error message with "Run Doctor" and "Open Install Instructions" quick-actions |
| Tests | `opencode-bridge.test.ts:63-102` — true/false/whitespace-trim cases; ENOENT handled |

**Status: PASS**

### 8.2 Do not vendor opencode

| Aspect | Status |
|--------|--------|
| Evidence | No `opencode` binary anywhere in the repo; `spawn("opencode", ...)` relies on PATH resolution |
| `configDir.ts` | Only ships config files under `resources/opencode-config/`, not the binary itself |

**Status: PASS**

### 8.3 Lazy `opencode serve` lifecycle + TTL + stop-on-idle

| Aspect | Status |
|--------|--------|
| Lazy start | `bridge.ts` `ensureServer()` — starts on first call; deduplicates via `_serverStartPromise` |
| Readiness detection | `_waitForReady()` — scans stdout/stderr for `/listen|ready|started/i`; 15 s timeout with alive-process fallback |
| Idle TTL | Default `DEFAULT_IDLE_TTL_MS = 600_000` (10 min); configurable via constructor `idleTtlMs` |
| Stop on idle | `_stopServer()` sends `SIGTERM`, clears timer, resets state |
| `OPENCODE_CONFIG_DIR` | **Now wired** — `_startServer()` sets env var from `_configDir` |
| Tests | `opencode-bridge.test.ts` — fake-timer test, `dispose()` tests |

**Status: PASS**

### 8.4 Directory targeting via `x-opencode-directory`

**Status: PASS** (unchanged)

### 8.5 CLI fallback when server start fails

| Aspect | Status |
|--------|--------|
| Fallback logic | Catch block sets `_mode = "cli"` on any server start error |
| `runCli()` method | Fully implemented with streaming, cancellation, and env propagation |
| Tests | `opencode-bridge.test.ts` — spawn error and immediate exit scenarios |

**Status: PASS**

### 8.6 Model override setting integration

| Aspect | Status |
|--------|--------|
| Generate command reads it | `generate.ts` reads `crumbpath.model` and passes via `--model` arg |
| Per-request, no config rewrite | Override is passed as CLI arg `--model`, not written to any config |

**Status: PASS**

### 8.7 Guided-UX fields requested best-effort

| Aspect | Status |
|--------|--------|
| Instruction block | `bridge.ts` `GUIDED_UX_INSTRUCTION_BLOCK` constant covers all guided-UX fields |
| Prompt builder | `buildWalkthroughPrompt()` appends instruction block to user prompt |
| Generation pipeline | **Now wired** — `generate.ts` dispatches via `runCli()` |
| Unit test | `opencode-bridge.test.ts` — `buildWalkthroughPrompt()` asserts instruction block content |

**Status: PASS**

### 8.8 Doctor command

**Status: PASS** (unchanged)

### 8.9 Integration test: guided-UX fields load and navigation prefers targets

**Status: PASS** (unchanged)

---

## Generation Pipeline: NOW WIRED

The `crumbpath.generate` command now implements the full flow:

1. Checks `bridge.checkAvailable()` — shows actionable error if missing
2. Prompts user for description (InputBox)
3. Prompts user for walkthrough name (InputBox, default slug from prompt)
4. Asks save target: Repo or Draft (QuickPick)
5. Reads `crumbpath.model` setting
6. Calls `bridge.buildWalkthroughPrompt(userPrompt)`
7. Calls `bridge.ensureServer()` — lazily starts server
8. Calls `bridge.runCli()` with `--agent walkthrough`, `--model`, and optional `--attach`
9. Streams stdout/stderr to dedicated "CrumbPath OpenCode" output channel
10. Supports cancellation via `vscode.window.withProgress`
11. Waits for `.crumbpath/<name>.json` output file
12. Parses and validates with `parseWalkthroughJson()`
13. Saves to repo or draft depending on user choice
14. Refreshes tree view
15. Opens walkthrough in viewer (same as `crumbpath.open` but without QuickPick)

`OPENCODE_CONFIG_DIR` is wired into both `opencode serve` and `opencode run`.

---

## Previously Identified Gaps — Resolution

| # | Gap | Status | Resolution |
|---|-----|--------|------------|
| G1 | Generation pipeline not wired | **RESOLVED** | Full pipeline in `src/opencode/generate.ts`, wired from `extension.ts` |
| G2 | `getClient()` returns stub | Deferred | Stub remains; not needed for CLI-based generation |
| G3 | `?directory=` query param not implemented | Deferred | Only header approach used; CLI mode uses `cwd` |
| G4 | Model override never sent | **RESOLVED** | Model override passed as `--model` CLI arg |
| G5 | No test for `buildWalkthroughPrompt()` | **RESOLVED** | Unit test in `opencode-bridge.test.ts` |
| G6 | `OPENCODE_CONFIG_DIR` not set | **RESOLVED** | Wired in both `_startServer()` and `runCli()` via `_configDir` |

---

## Notes

1. **Architecture quality is high.** The bridge class is well-structured with injectable deps for testing, clean state management, and proper disposal.
2. **Test coverage is solid.** New tests cover `configDir` propagation, `runCli` streaming/env, `buildWalkthroughPrompt` content, `slugify`, and `buildRunArgs`.
3. **The generation pipeline uses CLI mode** (`opencode run`) rather than the SDK client, avoiding the `@opencode-ai/sdk` dependency while providing full functionality. When the server is running, `--attach` reuses it.
4. **Security config is wired.** `OPENCODE_CONFIG_DIR` is set in the spawn environment for both `serve` and `run` commands.
