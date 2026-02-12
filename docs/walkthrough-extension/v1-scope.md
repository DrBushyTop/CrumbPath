# V1 Scope (Thin but Useful)

V1 targets a workflow that feels great on TypeScript/JavaScript repos, while staying format- and language-agnostic.

## Must Have

- Generate walkthrough from prompt via OpenCode CLI.
- Require `opencode` installed (local or remote extension host).
- Store walkthrough as `walkthroughs/<name>.json` + `walkthroughs/<name>.md`.
- Render Mermaid flowchart overview in a webview.
- Stepper navigation that jumps to file/range for each step.
- Drift detection on open (changed/missing/moved) with a simple report.
- Walkthrough agent runs with locked-down permissions (write only `walkthroughs/**`, no `bash`).

## Nice to Have

- ASCII rendering toggle.
- Sequence diagram view (optional tab).
- Targeted regeneration: regenerate a single step or a subgraph rooted at a node.
- CodeLens integration for nodes participating in a walkthrough.

## Explicitly Out of Scope (V1)

- Multi-repo/microservice aggregation.
- Full data lineage (schemas, constraints, migrations) beyond surfaced queries.
- Automatic PR creation or code changes.
- Enterprise/offline environments (locked-down networks, no outbound downloads).

## Acceptance Checks

- Opening a walkthrough does not require a full-project index to complete.
- Clicking any node reliably navigates (range-first, symbol-fallback).
- Drift report matches obvious edits (rename/move/delete).
