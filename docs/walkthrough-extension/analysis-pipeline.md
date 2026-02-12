# OpenCode Analysis Pipeline (First-Time + Incremental)

This pipeline assumes first-time analysis can be slower, but repeat runs should be incremental.

## Goal

Generate `walkthroughs/<name>.json` (canonical) plus `walkthroughs/<name>.md` (derived) from:

- a natural-language prompt
- optional entrypoints
- the current workspace code

Assumption: OpenCode runs as a local server process and the extension targets the active workspace by passing a directory (`?directory=` or `x-opencode-directory`).

## Pipeline Stages

### 1) Workspace Survey (Programmatic)

- Detect languages and toolchains (e.g. `package.json`, `pyproject.toml`, `go.mod`).
- Detect framework signals (React/Next/Nest/Express/FastAPI/etc.).
- Collect candidate entrypoints:
  - frontend: routes/pages, router definitions, top-level components
  - backend: API route handlers, controllers, RPC endpoints
  - data: ORM models, query builders, SQL files

Output: a machine-readable inventory used for graph building.

### 2) Symbol + Reference Index (Programmatic)

Prefer VS Code language services / LSP when available:

- document symbols (name, kind, range)
- definition resolution
- call hierarchy (outgoing calls at minimum)

Target languages (V1):

- TypeScript/JavaScript (built-in language service)
- C# (via installed C# language service)
- Go (via installed Go language service)

Cache:

- symbol locations and fingerprints keyed by `{ workspaceFingerprint, file }`

### 3) Graph Construction (Programmatic)

- Start from chosen entrypoints.
- Expand `k` hops using call hierarchy and framework-specific connectors:
  - frontend event -> API call
  - API route -> controller/service
  - service -> DB query
- Emit edges with evidence and confidence.

Output: a directed graph (`nodes[]`, `edges[]`).

### 4) Walkthrough Step Synthesis (LLM-Assisted)

Given the graph and the prompt, the LLM:

- selects a minimal, coherent path (or set of paths)
- groups nodes into ordered steps
- produces `narrationMd` and `checkpoints`

Important: the LLM does not decide navigation targets; it references nodes that already have programmatic file/range data.

### 5) Render Outputs (Programmatic)

- Write `walkthroughs/<name>.json`.
- Generate `walkthroughs/<name>.md` from JSON:
  - Mermaid (flowchart default; sequence optional)
  - a step table and per-step narrative

## Incremental Updates

On subsequent opens/runs:

- Recompute per-node fingerprints for touched files.
- If a node changed, optionally recompute its outgoing call edges and update `outgoingEdgeHash` in memory.
- If edge evidence breaks, offer targeted regeneration:
  - regenerate a step
  - regenerate a subgraph rooted at a node (k hops)

## Supplying Context for Re-analysis (LLM-Assisted)

When the user triggers regeneration (step/subgraph/full), send a compact context bundle so the LLM doesn't have to rediscover everything:

- The current walkthrough JSON (nodes/edges/steps).
- A drift report:
  - nodes marked `changed/moved/missing/flow_changed`
  - broken edges + evidence that failed
- A dependency slice:
  - top N `sourceFiles` from `analysisContext` (if present)
  - plus any files that changed since generation
- Workspace signals:
  - git base/head (if available)
  - package/toolchain hints

The orchestrator can then ask sub-agents to:

- rebuild symbols/call edges for only changed files (programmatic)
- re-select the minimal affected path(s) (LLM-assisted)
- rewrite only affected steps (programmatic output + LLM narration)

## When Language Tooling Is Missing

If a language service cannot provide enough information (no symbols/definitions/call hierarchy), fall back to LLM-assisted analysis:

- provide the LLM with a bounded slice of relevant files (entrypoints + dependencies)
- mark derived edges as heuristic (low confidence)
- avoid pretending the graph is complete

## Full Re-analysis

Full re-analysis is recommended when incremental repair is likely to be misleading.

Proposed deterministic triggers (defaults):

- node drift ratio >= 30%
  - `changed + missing + moved + flow_changed` divided by total nodes
- broken edge trigger (hybrid count + ratio):
  - if `totalEdges < 25`: trigger when `brokenEdges >= 2` OR `brokenEdgeRatio >= 50%`
  - else: trigger when `brokenEdges >= 5` AND `brokenEdgeRatio >= 20%`
- critical break:
  - any node tagged `entrypoint` or `db` is `missing`
  - any broken edge that touches a node tagged `entrypoint` or `db`
- multiple top-level entrypoints changed (e.g. route restructuring)

Full re-analysis process:

1) Re-run Workspace Survey + Symbol/Reference Index.
2) Re-build the graph from (new) entrypoints.
3) Re-synthesize steps from the new graph.
4) Preserve stable concepts when possible (same labels/tags), but allow IDs to change.

## Multi-Agent Execution (OpenCode)

Recommended agent roles:

- Explorer agent: workspace survey + entrypoint candidates.
- Build/index agent: ensure language services/typecheck context when relevant (TS server, project references).
- Graph agent: construct nodes/edges + evidence.
- Narration agent: produce steps and narration from the graph.

The orchestrator composes outputs into a single JSON artifact.

## Model Default + Override

- Default: omit explicit model selection and rely on the user's OpenCode config default model.
- Override: extension setting can force a model for walkthrough generation/regeneration by sending the model per-request (preferred) or by using a dedicated agent config shipped via `OPENCODE_CONFIG_DIR`.
