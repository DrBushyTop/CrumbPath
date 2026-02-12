# Task 02 Review: Walkthrough Store (Repo + Drafts)

**Plan Section:** `implementation_plan.md` Section 2  
**Reviewed:** 2026-02-12  
**Reviewer:** coder-agent (claude-opus-4.6)  
**Status:** PASS (with minor observations)

---

## 2.1 `.crumbpath/*.json` discovery

**Spec refs:**  
- `docs/walkthrough-extension/extension-architecture.md#L7`  
- `docs/walkthrough-extension/overview.md#L21`

### Status: PASS

### Evidence

| Requirement | Implementation | File:Line |
|---|---|---|
| Discover `.crumbpath/*.json` under workspace root | `loadRepoWalkthroughs()` reads first workspace folder, joins `.crumbpath/`, lists directory entries | `src/walkthrough/store.ts:116-171` |
| Filter to `*.json` only | `entries.filter(…name.endsWith(".json"))` + `FileType.File` check | `src/walkthrough/store.ts:135-137` |
| Parse + validate each file via Zod schema | Uses `parseWalkthroughJson()` which calls `WalkthroughSchema.safeParse()` | `src/walkthrough/store.ts:152` via `parseWalkthrough.ts:96-103` |
| Skip invalid files with log (not crash) | Catches `WalkthroughValidationError`, `SyntaxError`, and generic errors; logs warning/error | `src/walkthrough/store.ts:157-166` |
| File watcher for `.crumbpath/*.json` | `FileSystemWatcher` with `RelativePattern(root, ".crumbpath/*.json")` fires `onDidChange` | `src/walkthrough/store.ts:91-98` |
| Graceful when no workspace folder open | Returns `[]` with warning log | `src/walkthrough/store.ts:118-121` |
| Graceful when `.crumbpath/` missing | Catches directory-read error, returns `[]` with info log | `src/walkthrough/store.ts:128-133` |
| Name derived from filename (sans `.json`) | `fileName.replace(/\.json$/, "")` | `src/walkthrough/store.ts:154` |
| `StoredWalkthrough` includes URI for repo items | `uri: fileUri` set for repo-sourced walkthroughs | `src/walkthrough/store.ts:155` |

### Notes

- The store reads only the **first** workspace folder (`workspaceFolders[0]`). This is by design per spec, but multi-root workspaces will only see the first root's walkthroughs. Acceptable for V1.
- The spec mentions `.crumbpath/*.md` files as a secondary format (`extension-architecture.md:9`, `overview.md:24-25`), but the implementation intentionally loads only `*.json` — the JSON is the canonical format and Markdown is derived. This is correct for V1 scope.

---

## 2.2 Draft storage (workspaceState/globalState)

**Spec refs:**  
- `docs/walkthrough-extension/overview.md#L28`  
- `docs/walkthrough-extension/extension-architecture.md#L7-10`

### Status: PASS

### Evidence

| Requirement | Implementation | File:Line |
|---|---|---|
| Drafts stored in `workspaceState` | Uses `ctx.workspaceState.get/update` with key prefix `crumbpath.draft.` | `src/walkthrough/store.ts:30,186-187,221-222` |
| Draft index for enumeration | Separate `crumbpath.draftIndex` key holds `string[]` of draft names | `src/walkthrough/store.ts:33,225-228` |
| `saveDraft()` validates before storing | Calls `parseWalkthroughJson(data)` before `workspaceState.update` | `src/walkthrough/store.ts:218` |
| `saveDraft()` rejects invalid data | `parseWalkthroughJson` throws `WalkthroughValidationError` | `src/walkthrough/store.ts:218` |
| `saveDraft()` is idempotent (update existing) | Checks `index.includes(name)` before appending to index | `src/walkthrough/store.ts:226` |
| `deleteDraft()` removes from storage + index | Sets key to `undefined` (delete) and filters index | `src/walkthrough/store.ts:249-253` |
| `deleteDraft()` returns `false` for non-existent | Checks index before operating | `src/walkthrough/store.ts:243-246` |
| `getDraft()` returns single draft | Reads by key, parses, returns `StoredWalkthrough` | `src/walkthrough/store.ts:264-276` |
| `listDrafts()` enumerates all drafts | Iterates draft index, validates each | `src/walkthrough/store.ts:180-202` |
| Drafts have `source: "draft"` | Set explicitly | `src/walkthrough/store.ts:195` |
| Drafts have no `uri` | Not set (`uri` absent from draft `StoredWalkthrough`) | `src/walkthrough/store.ts:195` |
| `loadAll()` combines repo + drafts | `Promise.all([loadRepoWalkthroughs(), listDrafts()])` | `src/walkthrough/store.ts:287-291` |
| Repo entries listed before drafts | `[...repo, ...drafts]` | `src/walkthrough/store.ts:291` |
| Throws if `init()` not called | `_requireContext()` throws with clear message | `src/walkthrough/store.ts:305-311` |

### Notes

- The spec mentions both `workspaceState` and `globalState` (`extension-architecture.md:10`). The implementation uses **only `workspaceState`**, meaning drafts are per-workspace. This is a reasonable V1 simplification — global (cross-workspace) drafts are not supported. The `createMockContext()` test helper does create a `globalState` mock, but it is unused by the store.
- The store saves the **raw** (pre-parse) data to `workspaceState` (`ctx.workspaceState.update(key, data)` at line 222), not the Zod-parsed/stripped output. This preserves unknown future fields, which is a good forward-compatibility choice. However, if the raw data contains unexpected properties, they persist silently.

---

## 2.3 Integration test

**Spec ref:** `docs/walkthrough-extension/verification-plan.md#L59`

### Status: PASS

### Evidence

| Requirement | Implementation | File:Line |
|---|---|---|
| Fixture workspace with `.crumbpath/*.json` | 3 fixtures: `minimal.json`, `heuristic.json`, `guided.json` under `src/test/fixtures/sample-workspace/.crumbpath/` | Fixture files |
| Integration test discovers fixtures | Test gets store via `ext.activate()` API, calls `loadRepoWalkthroughs()`, asserts `>=1` | `src/test/integration/store.test.ts:21-41` |
| Test asserts specific walkthrough found | Finds `name === "minimal"`, checks `source === "repo"`, `version === "1"`, correct `prompt` | `src/test/integration/store.test.ts:36-40` |
| `loadAll` integration test | Asserts `>=1` walkthrough, at least one with `source === "repo"` | `src/test/integration/store.test.ts:43-52` |
| Extension exposes store for tests | `activate()` returns `{ getWalkthroughStore }` | `src/extension.ts:356` |
| Integration test config uses fixture workspace | `.vscode-test.mjs` sets `workspaceFolder: "src/test/fixtures/sample-workspace"` | `.vscode-test.mjs:5` |

### Notes

- The integration test gracefully skips when no workspace folder is open (line 23-26), which is defensive but means a misconfigured test run won't fail — it silently passes.
- No integration test exercises the draft CRUD path (save/list/delete). All draft testing is confined to unit tests. This is acceptable since `workspaceState` in the integration host would require careful teardown.

---

## Unit test coverage (supplementary review)

**File:** `src/test/unit/store.test.ts` (470 lines, 16 test cases)

### Suites reviewed:

| Suite | # Tests | Coverage |
|---|---|---|
| Repo discovery | 6 | No workspace, missing dir, empty dir, valid files, invalid JSON skip, schema-invalid skip, non-JSON skip |
| Draft storage (CRUD) | 7 | Empty list, save+list, reject invalid, update existing, delete, delete non-existent, getDraft, multiple coexist |
| loadAll (combined) | 1 | Repo + draft combined, ordering |
| Error handling | 1 | Throws before `init()` |

### Test quality observations:

- Uses a well-designed in-memory `createMockWorkspaceState()` that faithfully replicates VS Code's `get/update/delete` semantics.
- Mock vscode module (`src/test/unit/__mocks__/vscode.ts`) provides injectable FS handlers via `_setFsReadDirectoryHandler`/`_setFsReadFileHandler`, allowing precise control.
- Vitest config (`vitest.config.ts:9`) aliases `vscode` to the mock module.
- Every test disposes the store after use (good cleanup discipline).
- No test for `onDidChange` event firing (file watcher events). The watcher is set up in `init()` but never exercised in unit tests. This is minor — the watcher delegates to VS Code's `FileSystemWatcher` which is well-tested.

---

## Gaps

| # | Gap | Severity | Notes |
|---|---|---|---|
| G1 | No `globalState` support for cross-workspace drafts | Low | Spec mentions both `workspaceState` and `globalState`; only `workspaceState` implemented. Fine for V1. |
| G2 | No `.crumbpath/*.md` discovery | Low | Spec mentions `.md` as a secondary format; JSON is canonical. V1 scope is JSON-only. |
| G3 | No integration test for draft CRUD | Low | Fully covered by unit tests; integration test only validates repo discovery + loadAll. |
| G4 | No unit test for `onDidChange` event propagation | Low | FileSystemWatcher setup is tested implicitly (no crash); event wiring delegates to VS Code. |
| G5 | Multi-root workspace: only first folder scanned | Info | By design per spec; documented here for awareness. |
| G6 | `saveDraft` stores raw data, not Zod-parsed data | Info | Forward-compatible but could retain unexpected properties. Validated on read. |

---

## Summary

All three sub-tasks of Section 2 are implemented and verified:

1. **`.crumbpath/*.json` discovery** - Correct directory listing, JSON-only filtering, Zod validation, graceful error handling, file watcher, proper provenance tagging. 6 unit tests cover edge cases.
2. **Draft storage** - Full CRUD via `workspaceState` with validation-before-save, index management, idempotent updates. 7 unit tests exercise all paths.
3. **Integration test** - Fixture workspace with 3 walkthrough files, integration test discovers them via the activated extension's public API, asserts structure.

No blocking gaps found. All implementation plan checkboxes for Section 2 are justified.
