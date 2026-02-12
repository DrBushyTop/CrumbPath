# Task 01 Review: Walkthrough Data Model + JSON Validation

Reviewed: 2026-02-12
Specs checked:
- `docs/walkthrough-extension/walkthrough-format.md`
- `docs/walkthrough-extension/editor-guidance-ux.md`
- `implementation_plan.md` section 1

## 1. TypeScript Types (`src/walkthrough/types.ts`)

**Status: PASS**

### Evidence

| Spec requirement (walkthrough-format.md) | Type/Interface | File:Line | Present |
|---|---|---|---|
| `version` (string) | `Walkthrough.version` | types.ts:304 | Yes |
| `createdAt` (ISO timestamp) | `Walkthrough.createdAt` | types.ts:306 | Yes |
| `createdBy` (`{ tool, model?, extensionVersion? }`) | `CreatedBy` | types.ts:246-250 | Yes |
| `prompt` (string) | `Walkthrough.prompt` | types.ts:309 | Yes |
| `workspaceFingerprint?` | `WorkspaceFingerprint` | types.ts:253-257 | Yes |
| `nodes` (array) | `WalkthroughNode[]` | types.ts:312 | Yes |
| `edges` (array) | `WalkthroughEdge[]` | types.ts:314 | Yes |
| `steps` (array) | `WalkthroughStep[]` | types.ts:316 | Yes |
| `analysisContext?` | `AnalysisContext` | types.ts:290-297 | Yes |
| Node: `id`, `kind`, `label`, `file?`, `range?`, `symbol?`, `language?`, `tags?`, `fingerprint?` | `WalkthroughNode` | types.ts:106-134 | Yes |
| Edge: `from`, `to`, `type`, `evidence?` (callsite/symbolResolution/heuristic) | `WalkthroughEdge` | types.ts:178-192 | Yes |
| Step: `id`, `title`, `nodeIds`, `narrationMd`, `checkpoints?` | `WalkthroughStep` | types.ts:218-241 | Yes |
| Fingerprint: `textHash`, `gitBlob?`, `rangeHash?`, `createdAt`, `outgoingEdgeHash?`, `incomingEdgeHash?` | `Fingerprint` | types.ts:90-103 | Yes |
| `NodeKind` enum values (8 values) | `NodeKind` | types.ts:29-38 | Yes |
| `EdgeType` enum values (10 values) | `EdgeType` | types.ts:139-149 | Yes |
| `DriftStatus` (runtime, not persisted) | `DriftStatus` | types.ts:327-333 | Yes |
| `AnalysisContext` sub-types: `Inventory`, `GraphStats`, `EntrypointCandidate` | multiple | types.ts:262-297 | Yes |

All fields from `walkthrough-format.md#L20-L90` are faithfully represented. `Range` and `Position` are 0-based per VS Code convention (documented in comment).

### Gaps

None.

---

## 2. Guided Editor UX Types (editor-guidance-ux.md extensions)

**Status: PASS**

### Evidence

| Spec requirement (editor-guidance-ux.md) | Type/Interface | File:Line | Present |
|---|---|---|---|
| `WalkthroughNodeTarget` discriminated union: `definition`, `callsite`, `related` | `WalkthroughNodeTarget` | types.ts:81-84 | Yes |
| Definition target: `type`, `file`, `range`, `symbol?` | `WalkthroughNodeTargetDefinition` | types.ts:50-55 | Yes |
| Callsite target: `type`, `file`, `range`, `edgeId?`, `textSnippet?` | `WalkthroughNodeTargetCallsite` | types.ts:58-65 | Yes |
| Related target: `type`, `file`, `range`, `reason` (required) | `WalkthroughNodeTargetRelated` | types.ts:68-74 | Yes |
| `WalkthroughNode.targets?` | field | types.ts:131 | Yes |
| `WalkthroughNode.summaryMd?` | field | types.ts:133 | Yes |
| `StepFocus`: `primaryNodeId`, `mode?` (`"definition" | "callsite" | "both"`) | `StepFocus` | types.ts:200-205 | Yes |
| `Substep`: `title?`, `nodeId`, `preferTargetType?` (`"definition" | "callsite"`) | `Substep` | types.ts:208-215 | Yes |
| `WalkthroughStep.focus?` | field | types.ts:235 | Yes |
| `WalkthroughStep.substeps?` | field | types.ts:240 | Yes |
| `WalkthroughEdge.id?` (optional stable identity) | field | types.ts:183-184 | Yes |

All types match the spec's TypeScript snippets at editor-guidance-ux.md lines 53-135 exactly. The discriminated union for targets uses the same `type` discriminator. `reason` on `related` targets is correctly required (not optional).

### Gaps

None.

---

## 3. Zod Schema Validation (`src/walkthrough/schema.ts`)

**Status: PASS**

### Evidence

- Uses Zod (`zod` ^4.3.6 in `dependencies`).
- Every type in `types.ts` has a corresponding Zod schema in `schema.ts`.
- Core constraints enforced:
  - `id`, `label`, `name`, `prompt`, `version` all require `.min(1)` (non-empty strings).
  - `line` and `character` use `.int().min(0)` (non-negative integers).
  - `nodes` array requires `.min(1)` (at least one node).
  - `steps` array requires `.min(1)` (at least one step).
  - `nodeIds` per step requires `.min(1)` (at least one nodeId).
  - `edges` array allows empty (`.array(...)` with no `.min()`), which is correct (a walkthrough can have zero edges).
- Discriminated union for node targets: `z.discriminatedUnion("type", [...])` at schema.ts:73-77.
- All optional fields use `.optional()`.
- `NodeKindSchema` has all 8 values; `EdgeTypeSchema` has all 10 values.
- `StepFocusModeSchema` = `z.enum(["definition", "callsite", "both"])`.
- `SubstepPreferTargetTypeSchema` = `z.enum(["definition", "callsite"])` (correctly excludes `"both"`).

### Gaps

None.

---

## 4. Validation at Load Time (`src/walkthrough/parseWalkthrough.ts`)

**Status: PASS**

### Evidence

- `parseWalkthroughJson(raw, fileName?)` validates via `WalkthroughSchema.safeParse(raw)`.
- On failure: throws `WalkthroughValidationError` with:
  - Structured `issues` array (`{ path, message }`).
  - Human-readable error message including the file name, error count, and per-field details.
  - JSON path formatting (e.g., `nodes[0].range.start.line`).
- Returns typed `Walkthrough` on success.
- Spec requirement for "actionable errors" is met: issues include the full JSON path and the Zod validation message.

### Gaps

None.

---

## 5. Backwards Compatibility for Optional Guided-UX Fields

**Status: PASS**

### Evidence

- **Schema design**: All guided-UX fields (`targets`, `summaryMd`, `focus`, `substeps`, `edge.id`) are `.optional()` in the Zod schema. A walkthrough without any of these fields validates successfully.
- **Fixture files demonstrate both paths**:
  - `minimal.json`: No guided-UX fields at all. Validates successfully.
  - `guided.json`: Full guided-UX fields (`targets`, `summaryMd`, `focus`, `substeps`, edge `id`). Validates successfully.
  - `heuristic.json`: Only edge `id` present (no node targets/summaryMd, no step focus/substeps). Validates successfully.
- **Spec compliance**: editor-guidance-ux.md line 45 states: *"These additions are optional fields in V1; the extension must handle older artifacts."* The schema correctly allows older artifacts without any guided-UX fields.

### Gaps

None.

---

## 6. Unit Tests (`src/test/unit/parseWalkthrough.test.ts`)

**Status: PASS**

### Evidence

Test file: 709 lines, 7 `describe` blocks, comprehensive coverage.

| Spec requirement | Test coverage | Status |
|---|---|---|
| Invalid JSON rejected | `null`, `string`, `{}`, missing fields, empty arrays | Yes |
| Minimal valid JSON loads | `minimalValid()` fixture, typed return | Yes |
| Fully populated JSON loads | `fullyPopulated()` with all optional fields | Yes |
| Type checking (line/char) | String, float, and negative values rejected | Yes |
| Enum validation | Unknown node kinds and edge types rejected | Yes |
| Error message quality | File name, JSON path, multi-error, singular/plural | Yes |
| All valid node kinds accepted | Loop over 8 kinds | Yes |
| All valid edge types accepted | Loop over 10 types | Yes |
| Guided-UX: definition targets | Accepted + type checked | Yes |
| Guided-UX: callsite targets | Accepted with `edgeId` + `textSnippet` | Yes |
| Guided-UX: related targets | Accepted, `reason` required verified | Yes |
| Guided-UX: mixed targets | 3-target array | Yes |
| Guided-UX: unknown target type | Rejected | Yes |
| Guided-UX: missing file on target | Rejected | Yes |
| Guided-UX: summaryMd | Accepted | Yes |
| Guided-UX: edge id (present + absent) | Both paths tested | Yes |
| Guided-UX: step focus (all modes + no mode) | 4 tests | Yes |
| Guided-UX: invalid focus mode | Rejected | Yes |
| Guided-UX: empty primaryNodeId | Rejected | Yes |
| Guided-UX: substeps (all combinations) | 3-substep test | Yes |
| Guided-UX: invalid preferTargetType | Rejected (`"both"` not valid) | Yes |
| Guided-UX: empty substep nodeId | Rejected | Yes |
| Backwards compat: minimal without new fields | All new fields `undefined` | Yes |
| Backwards compat: fully populated without new fields | Loads fine | Yes |
| Combined: all new UX fields together | Full integration test | Yes |

### Additional Layer 0 test infrastructure

- `src/test/unit/fixtureValidation.test.ts`: Discovers all `.crumbpath/*.json` under fixtures and validates each against the schema. Asserts at least one fixture exists.
- `scripts/validate-schema.ts`: CLI script for CI/pre-commit schema validation. Used in `bun run validate:schema` and `bun run test:layer0`.
- `package.json` scripts: `test:layer0` = typecheck + lint + schema validation; `test:layer1` = vitest unit tests; `test:ci` = full pipeline.

### Gaps

None.

---

## Summary

| Checklist item (implementation_plan.md section 1) | Status |
|---|---|
| TS types for walkthrough JSON schema (nodes, edges, steps, fingerprints, analysisContext) | PASS |
| Extend types for guided editor UX (targets, summaryMd, focus, substeps, edge.id) | PASS |
| JSON schema validation at load time (reject invalid with actionable errors) | PASS |
| Update schema to accept optional guided-UX fields + older artifacts | PASS |
| Unit tests: invalid JSON rejected; minimal valid JSON loads | PASS |
| Unit tests: artifacts with targets/summaryMd/focus/substeps validate and load | PASS |

**Overall Status: PASS -- No gaps found. All spec requirements from `walkthrough-format.md` and `editor-guidance-ux.md` are faithfully implemented in types, schema, parse logic, and tests.**

### Notes

- The Zod schema and TypeScript types are maintained in separate files (`schema.ts` / `types.ts`). The comment in `schema.ts` line 3 says "keep in sync" -- this is a manual discipline concern. A potential improvement (not a gap) would be to derive one from the other via `z.infer`, but the current cast in `parseWalkthrough.ts:100` (`result.data as Walkthrough`) is safe given structural equivalence.
- `HeuristicEvidence.confidence` is typed as `string` in both types and schema, while the spec examples suggest `"low"` as a value. No enum constraint exists. This is not a gap per spec (the spec does not enumerate confidence values) but is worth noting for future tightening.
- The `EdgeEvidence` schema does not enforce "at least one field present" (the comment in types.ts says "at least one field should be present"). All three sub-fields are optional, so an empty `evidence: {}` would validate. This matches the Zod schema behavior but is a semantic gap worth noting for future refinement.
