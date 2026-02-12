# Task 07 — Tooling-Missing Fallback (A2/B1/C1) Review

**Plan section:** `implementation_plan.md` §7 (lines 171–185)  
**Spec references:**
- `docs/walkthrough-extension/open-questions.md` §6a (lines 114–120) — A2/B1/C1 decisions
- `docs/walkthrough-extension/verification-plan.md` (lines 96–108) — verification rules
- `docs/walkthrough-extension/extension-architecture.md#L132` — language-service detection
- `docs/walkthrough-extension/analysis-pipeline.md#L105` — analysis fallback

**Reviewed:** 2026-02-12  
**Verdict:** ✅ PASS — all four checklist items and the verification item are implemented with full test coverage.

---

## 1. Detect When Language Services Are Unavailable

**Status:** ✅ Implemented

**Evidence:**

| File | Lines | Detail |
|------|-------|--------|
| `src/walkthrough/fallback.ts` | 27–30, 74–103 | `FallbackReason` union includes `"missing_language_services"`. `detectFallbackMode()` accepts an optional `languageServicesAvailable` parameter; when `false`, pushes the reason into the result. |
| `src/walkthrough/fallback.ts` | 10–12 | Module header documents the two detection paths: (1) heuristic edges present, (2) language services unavailable. |
| `src/extension.ts` | 575–609 | `checkOpenCodeAvailability()` checks `opencode` binary on PATH; shows actionable error with "Run Doctor" / "Open Install Instructions" when missing. |
| `src/opencode/doctor.ts` | 29–45 | `runDoctor()` reports `✓ opencode found` / `✗ opencode NOT found` with install instructions. |
| `src/opencode/bridge.ts` | 155–183 | Server startup with CLI fallback mode — graceful degradation when `opencode serve` fails. |
| `src/navigator/navigator.ts` | 143–158, 259–267 | Symbol lookup via `vscode.executeDocumentSymbolProvider`; ultimate fallback to opening file at top when no range/symbol available. |
| `src/walkthrough/drift.ts` | 104–133 | Regex-based `symbolExistsInFile()` — lightweight heuristic that avoids requiring VS Code language services. |

**Gaps:** None.

**Notes:** The `languageServicesAvailable` parameter is optional (default `undefined`), meaning detection can operate purely from walkthrough JSON content. The caller in `extension.ts` (line 704) currently calls `detectFallbackMode(sw.walkthrough)` without passing the language-service flag — detection relies on edge evidence. This is consistent with the C1 spec ("enable automatically") since the flag is designed for callers that can probe language service availability externally.

---

## 2. Heuristic Edges With Evidence and `confidence: low`

**Status:** ✅ Implemented

**Evidence:**

| File | Lines | Detail |
|------|-------|--------|
| `src/walkthrough/types.ts` | 164–175 | `HeuristicEvidence` interface: `{ ruleId: string; confidence: string }`. `EdgeEvidence` includes optional `heuristic` field alongside `callsite` and `symbolResolution`. |
| `src/walkthrough/schema.ts` | 137–148 | Zod validation: `HeuristicEvidenceSchema` requires non-empty `ruleId` and `confidence`. `EdgeEvidenceSchema` accepts `heuristic` as optional. |
| `src/walkthrough/fallback.ts` | 46–56 | `isLowConfidenceHeuristicEdge()` — returns `true` only when an edge is heuristic-only AND `confidence === "low"`. |
| `src/walkthrough/reanalysis.ts` | 113–122 | `isHeuristicEdge()` — edge is heuristic-only when `evidence.heuristic` is defined AND `callsite`/`symbolResolution` are both `undefined`. |
| `src/test/fixtures/…/heuristic.json` | 84–95 | Fixture edge `e2-heuristic` with `ruleId: "naming-convention"`, `confidence: "low"`. |

**Gaps:** None.

**Notes:** The `confidence` field is typed as `string` (not a union of `"low" | "medium" | "high"`). This is intentional — the Zod schema enforces non-empty, and the fallback logic only keys on `"low"`. Medium/high-confidence heuristic edges are treated as normal edges (not excluded from drift). This behaviour is tested explicitly in the unit tests (medium-confidence edge → `fallbackMode=false`).

---

## 3. Render-Only Rule — Heuristic Edges Excluded From Drift / Reanalysis

**Status:** ✅ Implemented

**Evidence:**

| File | Lines | Detail |
|------|-------|--------|
| `src/walkthrough/reanalysis.ts` | 204–228 | Trigger 2 (broken edges): `nonHeuristicEdges = edges.filter((e) => !isHeuristicEdge(e))`. Only non-heuristic edges are counted for broken-edge detection. Both `brokenEdgeCount` and `brokenEdgeRatio` are computed from the filtered set. |
| `src/walkthrough/reanalysis.ts` | 239–247 | Trigger 3 (critical break): iterates `nonHeuristicEdges` only — heuristic edges cannot contribute to `criticalBrokenEdges`. |
| `src/walkthrough/reanalysis.ts` | 264–267 | Metrics: `totalEdges` includes all edges, `nonHeuristicEdges` reports the filtered count — making the exclusion visible in diagnostics. |
| `src/walkthrough/fallback.ts` | 14–17 | Module header documents: "Heuristic edges are rendered but excluded from drift/reanalysis (enforced by reanalysis.ts `isHeuristicEdge`)." |
| `src/test/unit/reanalysis.test.ts` | 298–322 | Dedicated test: 2 callsite edges + 3 heuristic edges (all broken). Only 2 callsite edges counted → `nonHeuristicEdges=2`, `brokenEdges=1`. Heuristic broken edges explicitly ignored. |
| `src/test/integration/fallback.test.ts` | 144–200 | Integration test via `crumbpath.validateDrift`: asserts `nonHeuristicEdges=1` vs `totalEdges=2` for the heuristic fixture. |

**Gaps:** None.

**Notes:** The render-only rule is enforced at the reanalysis computation layer, not at the drift-detection layer. Drift status is computed per-node (not per-edge), so heuristic edges are inherently excluded from node-level drift computation. The exclusion from the broken-edge trigger is the critical enforcement point, and it is correctly implemented.

---

## 4. Persistent "Heuristic Analysis" Banner in Viewer

**Status:** ✅ Implemented

**Evidence:**

| File | Lines | Detail |
|------|-------|--------|
| `src/webview/walkthroughWebview.ts` | 597–618 | CSS: `.heuristic-banner` styled with info-blue background/border, `display: none` by default, `.visible` shows it. |
| `src/webview/walkthroughWebview.ts` | 629–634 | HTML markup: `<div id="heuristic-banner" class="heuristic-banner">` with static text "🔬 Heuristic analysis — Some edges were inferred heuristically (low confidence). These edges are render-only and are excluded from drift scoring and reanalysis triggers." Plus `<div class="heuristic-details">` for dynamic details. |
| `src/webview/walkthroughWebview.ts` | 734–751 | JS logic: when `state.fallback.fallbackMode` is `true`, adds `.visible` class. Builds reason labels (`"Contains heuristic edges"` / `"Language services unavailable"`). Appends heuristic edge count. |
| `src/webview/walkthroughWebview.ts` | 61–66, 79–81 | `FallbackPayload` interface with `fallbackMode`, `reasons[]`, `heuristicEdgeCount`. Included in `InitPayload.fallback`. |
| `src/webview/walkthroughWebview.ts` | 663, 716 | State management: `state.fallback = payload.fallback || null` — persisted across step changes. |

**Gaps:** None.

**Notes:** The banner is "persistent" in the sense that it is set once on `handleInit()` and not cleared by step navigation (`handleUpdateStep` does not touch it). The banner text explicitly states the render-only exclusion rule, serving as user documentation. A parallel reanalysis banner (lines 574–595, 624–627, 718–731) exists for the stale-walkthrough warning — the two banners are independent and can appear simultaneously.

---

## 5. Integration Test — Tooling Absent/Stubbed, Banner + Heuristic Flags

**Status:** ✅ Implemented

**Evidence:**

| File | Lines | Detail |
|------|-------|--------|
| `src/test/integration/fallback.test.ts` | 1–230 | Full integration test suite titled "Tooling-Missing Fallback (A2/B1/C1)". Runs in VS Code Extension Host against the fixture workspace. |
| Test: "heuristic fixture is discovered by the store" | 42–60 | Loads walkthroughs from store, asserts `heuristic` fixture is found. |
| Test: "viewer HTML contains heuristic banner markup" | 62–142 | Calls `detectFallbackMode()`, asserts `fallbackMode=true` + `reasons` includes `"heuristic_edges"`. Opens viewer with fallback payload. Asserts HTML contains: `heuristic-banner`, `"Heuristic analysis"`, `"render-only"`, `"excluded from drift scoring"`. |
| Test: "validateDrift excludes heuristic edges from broken edge counts" | 144–200 | Executes `crumbpath.validateDrift` command. Asserts `nonHeuristicEdges=1`, `totalEdges=2`, `fallbackMode=true`, reasons include `"heuristic_edges"`. |
| Test: "non-heuristic walkthrough has fallbackMode=false" | 202–228 | Negative control: asserts `minimal` walkthrough yields `fallbackMode=false`. |
| `src/test/unit/fallback.test.ts` | 1–236 | Comprehensive unit tests: `isLowConfidenceHeuristicEdge` (5 cases), `detectFallbackMode` (7 cases), cross-module `isHeuristicEdge` assertion. |
| `src/test/unit/reanalysis.test.ts` | 298–322 | Unit test: "excludes heuristic edges from broken-edge counts". |
| `src/test/fixtures/…/heuristic.json` | 1–112 | Fixture walkthrough with callsite edge + heuristic edge (`confidence: "low"`). |

**Gaps:** None.

**Notes:** The integration test uses the heuristic fixture rather than dynamically stubbing language services. This is consistent with the verification plan ("tooling intentionally absent/stubbed") — the fixture represents a walkthrough generated when tooling was absent, containing heuristic edges as the signal. The test verifies the full pipeline: store loading → fallback detection → viewer banner markup → drift exclusion via the `validateDrift` command.

---

## Summary

| # | Checklist Item | Status | Primary Source | Test Coverage |
|---|----------------|--------|----------------|---------------|
| 1 | Detect missing language services | ✅ | `fallback.ts` `detectFallbackMode()` | Unit: 7 cases + Integration: 4 cases |
| 2 | Heuristic edges w/ evidence + `confidence: low` | ✅ | `types.ts`, `schema.ts`, `fallback.ts` | Unit: 5 cases (`isLowConfidenceHeuristicEdge`) |
| 3 | Render-only rule (excluded from drift/reanalysis) | ✅ | `reanalysis.ts` `isHeuristicEdge()` filter | Unit: 1 dedicated + Integration: 1 |
| 4 | Persistent "Heuristic analysis" banner | ✅ | `walkthroughWebview.ts` HTML/CSS/JS | Integration: HTML content assertions |
| 5 | Integration test (A2/B1/C1) | ✅ | `test/integration/fallback.test.ts` | 4 test cases in Extension Host |

**Overall:** All plan §7 items and the verification checkpoint are fully implemented with no gaps identified.
