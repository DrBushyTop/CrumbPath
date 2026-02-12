# Task 05 Review: Navigator (file/range + symbol fallback)

**Reviewed**: 2026-02-12
**Spec refs**: `implementation_plan.md` Section 5 (lines 91-112), `extension-architecture.md#L16`, `editor-guidance-ux.md#L36-L48`
**Source files**:
- `src/navigator/navigator.ts` (326 lines)
- `src/navigator/targets.ts` (283 lines)
- `src/guidance/guidanceController.ts` (advance/Next/Prev integration)
- `src/extension.ts` (command wiring, legacy fallback path)

**Test files**:
- `src/test/unit/navigator.test.ts` (367 lines, 10 tests)
- `src/test/unit/targets.test.ts` (590 lines, 26 tests)
- `src/test/unit/guidanceController.test.ts` (advance/wrapping tests)
- `src/test/integration/navigator.test.ts` (159 lines, 5 tests)
- `src/test/integration/guidedUx.test.ts` (473 lines, 7 tests incl. target/focus ordering)

---

## 1. File/Range Navigation

**Status**: PASS

**Evidence**:
- `navigateToNode()` (navigator.ts:180-268) resolves `node.file` relative to `workspaceRoot` via `Uri.joinPath`, opens the document with `workspace.openTextDocument`, and reveals the range via `showTextDocument({ selection })` + `editor.revealRange(InCenterIfOutsideViewport)`.
- `toVscodeRange()` (line 33-40) converts 0-based `Range` type to VS Code `Range`.
- `isRangeUsable()` (line 49-65) guards against:
  - `undefined` range
  - Zero-span sentinel `(0,0)-(0,0)`
  - Out-of-bounds (`start.line >= doc.lineCount`)
- Range navigation returns `{ status: "ok", method: "range" }`.
- File-not-found is caught via try/catch on `openTextDocument` and returns `{ status: "file-not-found" }`.
- No-file guard returns `{ status: "no-file" }`.
- Fallback (no range, no symbol) opens file at top and returns `{ status: "ok", method: "fallback" }`.

**Unit tests** (navigator.test.ts):
- `navigates by range when range is present and usable` -- verifies selection line 5-10, revealRange called
- `returns file-not-found when openTextDocument throws`
- `returns no-file when node has no file property`
- `opens file at top when neither range nor symbol is available`
- `falls back when range start equals document lineCount` -- boundary test

**Integration tests** (navigator.test.ts):
- `opens file and reveals range when range is valid` -- real VS Code editor, verifies selection lines
- `returns file-not-found for a missing file`
- `returns no-file when node has no file property`
- `opens file at top when no range and no symbol`

---

## 2. `targets[]` Support

**Status**: PASS

**Evidence**:
- Type system: `WalkthroughNodeTarget` is a discriminated union of `definition | callsite | related` (types.ts:81-84). `WalkthroughNode.targets?: WalkthroughNodeTarget[]` (types.ts:131).
- `navigateToNode()` tries `node.targets` FIRST (navigator.ts:187-201), before the legacy `file/range/symbol` path. It calls `selectNodePrimaryTarget()` and then `navigateToResolvedTarget()`.
- `navigateToResolvedTarget()` (navigator.ts:276-315) opens the target file + reveals the target range. Returns `{ status: "ok", method: "target" }`.
- If target navigation fails (file not found), it falls through to legacy path with a logged warning.

**Target selection** (targets.ts):
- `selectNodePrimaryTarget()` (line 70-102):
  - Priority order: definition (0) > callsite (1) > related (2) via `TARGET_TYPE_PRIORITY`.
  - `preferType` parameter: tries preferred type first, then standard priority.
  - Falls back to `node.file + node.range` as `node-fallback` when targets absent/empty.
  - Returns `undefined` when no targets, file, or range.
- `selectEdgeCallsiteTarget()` (line 116-159):
  - 4-level cascade: edgeId match > edge.evidence.callsite > first callsite from "from" node > "to" node primary target.
  - Handles missing nodes gracefully (returns undefined).
- `resolvedFromTarget()` (line 270-282): maps `WalkthroughNodeTarget` to `ResolvedTarget`, preserving `edgeId` only for callsite type.

**Unit tests** (targets.test.ts): 12 tests for `selectNodePrimaryTarget`:
- definition-first priority
- callsite when no definition
- related as only type
- preferType override
- preferType fallback when not found
- node-fallback (targets absent / empty)
- undefined when nothing available
- edgeId preserved on callsite
- edgeId undefined on definition

5 tests for `selectEdgeCallsiteTarget`:
- edgeId match
- evidence.callsite fallback
- first callsite from "from" node
- "to" node primary target fallback
- undefined for missing nodes
- evidence.callsite without edge.id field

**Integration tests** (guidedUx.test.ts):
- `navigation prefers targets over stale node.range` -- guided.json has `g1` with `range: line 999` (stale) but `targets[0].range: line 5-9`. Asserts `method === "target"` and selection at line 5-9.
- `guided.json loads via WalkthroughStore with targets, focus, and summaryMd` -- verifies all guided-UX fields survive load + validation.

---

## 3. Symbol Fallback

**Status**: PASS

**Evidence**:
- When `isRangeUsable()` returns false and `node.symbol` is present, `navigateToNode()` calls `lookupSymbol()` (navigator.ts:235-256).
- `lookupSymbol()` (line 143-158) uses `vscode.executeDocumentSymbolProvider` -- the preferred VS Code language-features API per spec.
- `findBestSymbol()` (line 98-135) recursively walks the `DocumentSymbol` tree with scoring:
  - Name match (case-sensitive): base score 1
  - Kind match (case-insensitive): +2
  - Container name match (from parent nesting): +1
- Returns `selectionRange` (preferred) falling back to `range` from the best match.
- Returns `{ status: "ok", method: "symbol" }` on success.
- Returns `{ status: "symbol-not-found" }` when:
  - Symbol provider returns empty/undefined
  - No matching symbol found in tree

**Unit tests** (navigator.test.ts):
- `falls back to symbol lookup when range is out of bounds` -- out-of-bounds range triggers symbol, verifies selectionRange line
- `falls back to symbol when range is zero-span sentinel (0:0-0:0)`
- `returns symbol-not-found when symbol lookup yields no match`
- `returns symbol-not-found when symbol provider returns empty`
- `returns symbol-not-found when symbol provider returns undefined`
- `picks the best match when multiple symbols share the same name` -- nested class method `UserProfile.render` vs standalone `render`, verifies correct line selected

**Integration test** (navigator.test.ts):
- `falls back to symbol lookup when range is out of bounds` -- uses real TS language service with `greetUser` symbol; gracefully handles test environments without TS language features

---

## 4. Deterministic Next/Prev Ordering

**Status**: PASS

**Evidence**:

### Ordering Rules (targets.ts)
- `computeStepFocusTargets()` (line 174-225) produces the ordered list per step:
  1. **Phase 1**: `step.focus.primaryNodeId` with `focusModeToPreferType(step.focus.mode)` mapping
  2. **Phase 2**: `step.substeps[]` in array order, each with optional `preferTargetType`
  3. **Phase 3**: remaining `step.nodeIds[]` in array order, each via `selectNodePrimaryTarget()`
  - Deduplication via `seenNodeIds` Set across all three phases
  - Nodes not found in `nodes[]` are silently skipped

- `computeAllFocusTargets()` (line 241-255) concatenates per-step targets in step order, producing `IndexedTarget[]` with `stepIndex` + `targetIndex` for mapping back to step context.

### Cursor Advancement
- **GuidanceController** (guidanceController.ts:187-215): `advance("next" | "prev")` uses modular arithmetic for wrapping: `(cursor + 1) % length` and `(cursor - 1 + length) % length`. Updates state with `stepIndex`, `stepId`, `focusNodeId`, and `focusTarget`. Fires change event.
- **Legacy path** (extension.ts:559-572): identical modular arithmetic wrapping, reads from cached `focusTargets[]`.
- Both paths call `navigateToResolvedTarget()` to execute navigation.

### `focusModeToPreferType()` (targets.ts:260-267):
- `"definition"` -> `"definition"`
- `"callsite"` -> `"callsite"`
- `"both"` or `undefined` -> `undefined` (standard priority)

**Unit tests** (targets.test.ts): 10 tests for `computeStepFocusTargets`:
- focus.primaryNodeId as first target
- focus.mode=callsite respected
- focus.mode=definition respected
- substeps in order between focus and remaining nodeIds
- substep preferTargetType respected
- nodeIds order fallback when no focus/substeps
- duplicate nodeIds deduplicated across phases
- missing nodes skipped gracefully
- node with no targets and no file skipped
- node-fallback for nodes without targets array
- empty array for step with no nodeIds

3 tests for `computeAllFocusTargets`:
- correct stepIndex and targetIndex assignment
- step indices monotonically non-decreasing
- empty for no steps

**GuidanceController unit tests** (guidanceController.test.ts):
- `advance('next') moves cursor forward`
- `advance('prev') moves cursor backward with wrapping`
- `advance wraps around at the end`
- `advance returns undefined when no targets`

**Integration tests** (guidedUx.test.ts):
- `computeStepFocusTargets respects focus and substeps` -- real guided.json artifact
- `computeAllFocusTargets produces deterministic order across steps` -- verifies monotonic step indices
- `crumbpath.next and crumbpath.prev do not throw` -- safety test for no-walkthrough state

---

## 5. Unit Test Coverage Summary

| Suite | File | Tests | Coverage Focus |
|-------|------|-------|---------------|
| Navigator | `unit/navigator.test.ts` | 10 | range, symbol fallback, edge cases |
| Targets | `unit/targets.test.ts` | 26 | node primary, edge callsite, step focus, all-targets ordering |
| GuidanceController | `unit/guidanceController.test.ts` | ~12 | advance/wrapping, state mgmt, events |

**Mock quality**: VS Code mock (`unit/__mocks__/vscode.ts`, 534 lines) provides:
- `MockRange`/`MockPosition` with `isEmpty` computed property
- `SymbolKind` enum with forward+reverse mapping
- Configurable `_setCommandResult` for symbol provider results
- Configurable `_setOpenTextDocumentHandler` for file open behavior
- `_getLastShowOptions`/`_getLastRevealedRange` for assertion on editor calls

---

## 6. Integration Test Coverage Summary

| Suite | File | Tests | Coverage Focus |
|-------|------|-------|---------------|
| Navigator | `integration/navigator.test.ts` | 5 | real file open, range reveal, symbol fallback |
| Guided UX | `integration/guidedUx.test.ts` | 7 | targets-first nav, store loading, focus ordering, hover, CodeLens, peek |

**Fixture quality**:
- `fixtures/workspace/src/example.ts` (21 lines): `greetUser` function + `UserService` class for symbol tests
- `fixtures/sample-workspace/src/greeter.ts` (18 lines): `greet` + `formatName` functions with ranges matching guided.json
- `fixtures/sample-workspace/.crumbpath/guided.json` (163 lines): full guided-UX artifact with stale `range: line 999`, targets, focus, substeps, edge IDs

---

## 7. Spec Compliance Matrix

| Spec Requirement | Spec Location | Status |
|---|---|---|
| Opens `node.file` + reveals `node.range` (range-first) | `extension-architecture.md#L16-17` | PASS |
| Falls back to symbol lookup when range is stale | `extension-architecture.md#L17,101` | PASS |
| Prefers VS Code language features over heuristics | `extension-architecture.md#L132` | PASS (`executeDocumentSymbolProvider`) |
| `node.targets[]` navigation when present | `editor-guidance-ux.md#L48` | PASS (targets-first in `navigateToNode`) |
| Definition preferred for node focus | `editor-guidance-ux.md#L48` | PASS (`TARGET_TYPE_PRIORITY`) |
| Callsite preferred for edge focus | `editor-guidance-ux.md#L40` | PASS (`selectEdgeCallsiteTarget`) |
| Deterministic Next/Prev ordering | `editor-guidance-ux.md#L36,41` | PASS (focus -> substeps -> nodeIds) |
| Step focus target (`steps[].focus`) | `editor-guidance-ux.md#L103-106` | PASS |
| Substeps progression within step | `editor-guidance-ux.md#L108-114` | PASS |
| Fallback ordering (nodeIds order) | `editor-guidance-ux.md#L36` | PASS |
| Graceful handling of older artifacts (no targets) | `editor-guidance-ux.md#L45` | PASS (node-fallback path) |

---

## Gaps

None identified. All five implementation plan items for Section 5 are completed and verified:

1. **Range-first navigation**: Implemented with full edge-case handling (stale, out-of-bounds, zero-span sentinel).
2. **`targets[]` support**: Full discriminated-union type system, priority ordering (definition > callsite > related), preferType override, node-fallback path.
3. **Symbol fallback**: Recursive best-match scoring (name + kind + containerName), uses `vscode.executeDocumentSymbolProvider`.
4. **Deterministic Next/Prev**: Three-phase ordering (focus -> substeps -> nodeIds), deduplication, modular-arithmetic wrapping, dual path (GuidanceController + legacy).
5. **Language feature preference**: `executeDocumentSymbolProvider` is the sole symbol lookup API; no heuristic parsing.

---

## Notes

- The Navigator is implemented as exported **functions** (`navigateToNode`, `navigateToResolvedTarget`), not a class. This is a deliberate design choice for simplicity and testability -- both TreeView and Webview consumers import these directly.
- Target selection logic in `targets.ts` is intentionally **pure** (no VS Code API dependency), making it unit-testable without mocks.
- The `guided.json` fixture cleverly uses `range: line 999` (stale/out-of-bounds) on node `g1` while providing correct `targets[]` ranges, ensuring integration tests actually exercise the targets-first path.
- The GuidanceController's `advance()` method updates the full guidance state (step, focusNode, focusTarget) atomically and fires a single change event, keeping all surfaces (tree, webview, editor decorations) in sync.
- `navigateToResolvedTarget()` has a secondary fallback: if the target's range is not usable in the opened document, it opens the file at the top rather than failing. This provides graceful degradation.
- There are **two** Next/Prev code paths: the primary `GuidanceController.advance()` and a legacy `advanceFocusCursor()` fallback in `extension.ts`. Both use identical wrapping logic and call `navigateToResolvedTarget()`. The legacy path is preserved for backwards compatibility when the GuidanceController is not initialized.
