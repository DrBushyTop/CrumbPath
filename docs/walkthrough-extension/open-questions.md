# Open Questions (Decisions Needed)

These are choices that affect UX, artifact stability, and how "smart" the extension should be.

## 1) Where Is the Source of Truth?

Options:

- JSON is canonical; Markdown is a derived view.
- Markdown is canonical; JSON is derived.

Decision:

- JSON is canonical; Markdown is generated from it.

## 1b) OpenCode Invocation Mode

Do we prefer:

- CLI mode (`opencode run`, per invocation, `cwd` = workspace root)
- Server mode (`opencode serve` lazily + SDK HTTP calls)

Recommendation:

- server mode for walkthrough generation/regeneration (typed APIs + structured output + per-request directory)
- keep CLI mode as a fallback if server start fails

## 1a) What Must Be Programmatic vs LLM?

Given the design goal "anything that can be done programmatically should be", where do we draw the line?

Proposed split:

- Programmatic:
  - symbol/range lookup
  - navigation
  - change detection (fingerprints, symbol existence)
  - call graph extraction when language services support it
- LLM-assisted analysis:
  - choosing entrypoints from a prompt
  - selecting which parts of a large graph to include
  - ordering steps and writing `narrationMd`
  - naming clusters (Frontend/API/Service/DB) based on conventions

## 2) Identity of a Node (Stability)

What defines a node ID?

- `file + symbol + signature`
- `symbol fully qualified name`
- internal UUID

Recommendation:

- internal UUID for stability inside a walkthrough, plus `symbol` metadata for lookup.

## 3) Drift Behavior

When drift is detected:

- purely informational (badges only)
- offer "repair" actions that update navigation ranges in memory
- offer "rewrite artifact" actions (requires explicit publish)

Recommendation:

- in-memory repair by default; rewriting files only on explicit action.

## 3a) Workspace Root Selection

Decision:

- The walkthrough root is the VS Code window workspace root (the folder the user opened).

Note:

- Multi-root workspaces are not a primary V1 target. If needed, default to the first workspace folder.

## 4) Regeneration Granularity

When something changes, what can OpenCode regenerate?

- entire walkthrough
- a single step
- subgraph rooted at node (k hops)

Recommendation:

- step + subgraph are first-class; full regen is a fallback.

## 5) Multi-Language / Multi-Framework Support

Do we pick a primary stack first (e.g. TS/Node + React) or go fully generic?

Decision:

- V1 optimized for TS/JS, but must also support C# and Go when language services are available.

Fallback rule:

- If VS Code language services cannot provide symbols/definitions/call hierarchy for a language, fall back to LLM-assisted analysis with reduced confidence (and mark edges as heuristic).

## 6) Evidence Model for Edges

How strict should edge evidence be?

- strict (must point to a concrete callsite/range)
- mixed (some edges allowed via heuristics)

Recommendation:

- mixed; but always include a confidence and the rule used.

## 6a) LLM Fallback When Tooling Is Missing

Decision: use A2, B1, C1.

- A2 (Heuristic graph fallback): LLM may add nodes/edges when language tooling is missing, but must attach evidence (grep match or quoted snippet + file path) and mark low confidence.
- B1 (Render-only): heuristic edges help visualization and narration but do not participate in drift scoring or re-analysis triggers.
- C1 (Automatic): enable automatically when VS Code language services cannot provide symbols/definitions/call hierarchy; show a persistent "Heuristic analysis" banner in the viewer.

## 7) Repository Policy

- Should `walkthroughs/` be committed by default?
- Do we support a `.walkthroughignore`?

Recommendation:

- support both local drafts and repo publishing; add `.walkthroughignore` later if needed.

## 8) Walkthrough Agent Permissions

Decision:

- The extension-shipped walkthrough agent(s) must not be able to write anywhere except `walkthroughs/**`.
- Writes to extension storage should be performed by the extension (not OpenCode).
