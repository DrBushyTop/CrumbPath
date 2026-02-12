# Walkthrough Artifact Format

The walkthrough format is designed to be:

- Repo-friendly (diffable, reviewable)
- Language-agnostic
- Renderable (Mermaid + ASCII)
- Verifiable (drift detection via fingerprints + evidence)

## Files

- `walkthroughs/<name>.md`
  - Narrative
  - Mermaid diagrams
  - Optional tables for steps/nodes
- `walkthroughs/<name>.json`
  - Canonical source of truth
  - Used by the extension for navigation, rendering, and drift detection

## JSON Schema (Proposed)

Top-level:

- `version`: format version string
- `createdAt`: ISO timestamp
- `createdBy`: `{ tool: "opencode", model?: string, extensionVersion?: string }`
- `prompt`: the user prompt used to generate this walkthrough
- `workspaceFingerprint?`: `{ gitHead?: string, lockfiles?: Record<string,string>, tsconfig?: string }`
- `nodes`: array of nodes in the walkthrough graph
- `edges`: array of directed edges between nodes
- `steps`: ordered walkthrough steps
- `analysisContext?`: optional context payload to support future re-analysis

Node:

- `id`: stable ID within this walkthrough
- `kind`: e.g. `component | route | handler | function | query | table | job | topic`
- `label`: display label
- `file?`: repo-relative path
- `range?`: `{ start: { line, character }, end: { line, character } }` (0-based for VS Code API)
- `symbol?`: `{ name, kind?, containerName? }`
- `language?`: `typescript | javascript | python | go | ...`
- `tags?`: freeform tags for grouping (e.g. `frontend`, `api`, `db`)
- `fingerprint?`: stored at generation time (see Drift)

Edge:

- `from`, `to`: node IDs
- `type`: `calls | renders | handles | queries | writes | publishes | subscribes | redirects | validates | maps`
- `evidence?`: how this edge was derived
  - `callsite?`: `{ file, range, textSnippet? }`
  - `symbolResolution?`: `{ fromSymbol, toSymbol }`
  - `heuristic?`: `{ ruleId, confidence }`

Step:

- `id`: stable step ID
- `title`: step title
- `nodeIds`: nodes involved in this step
- `narrationMd`: markdown narration
- `checkpoints?`: array of small verifiable statements (expected behavior)

## Drift Detection Fields

Recommended per-node fingerprint (at generation time):

- `fingerprint.textHash`: hash of normalized symbol text (whitespace-insensitive)
- `fingerprint.gitBlob?`: blob hash if the file is committed
- `fingerprint.rangeHash?`: hash of the original range text
- `fingerprint.createdAt`: timestamp

Optional (for detecting control-flow drift beyond text changes):

- `fingerprint.outgoingEdgeHash?`: hash of the set of outgoing edges discovered via programmatic tooling (e.g. call hierarchy)
- `fingerprint.incomingEdgeHash?`: hash of the set of incoming edges (optional; can be expensive)

## Re-analysis Support

When a walkthrough becomes stale, a re-analysis should give the LLM as much relevant context as possible while keeping the core behaviors programmatic.

Recommended optional `analysisContext` fields:

- `inventory?`: lightweight workspace inventory captured at generation time
  - `languages?`, `frameworkHints?`
  - `entrypointCandidates?`: `{ kind, file, symbol?, reason? }[]`
  - `dbHints?`: detected ORM/client libraries
- `graphStats?`: `{ nodes, edges, maxDepth, entryCount }`
- `selectionRationale?`: why these nodes/steps were chosen for the prompt
- `sourceFiles?`: list of repo-relative files the walkthrough depends on most (for targeted refresh)

This context is advisory: the extension still uses programmatic navigation and drift detection.

The extension recomputes fingerprints to mark nodes as:

- `unchanged`
- `changed` (text hash differs)
- `moved` (symbol found, range changed)
- `missing` (symbol no longer found)

Optional additional status:

- `flow_changed` (symbol exists, but outgoing edge set differs from the stored `outgoingEdgeHash`)

## Rendering Conventions

### Mermaid Flowchart

Use tags to cluster:

- `frontend` -> `api` -> `service` -> `db`

Example:

```mermaid
flowchart LR
  subgraph Frontend
    FE1[LoginForm.tsx: onSubmit]
  end
  subgraph API
    API1[POST /api/login]
  end
  subgraph Service
    S1[AuthService.login]
  end
  subgraph DB
    Q1[(SELECT user by email)]
  end

  FE1 -->|calls| API1
  API1 -->|calls| S1
  S1 -->|queries| Q1
```

### Mermaid Sequence Diagram (Optional)

Use when request/response ordering matters:

```mermaid
sequenceDiagram
  participant UI as Frontend
  participant API as API Route
  participant S as Service
  participant DB as Database

  UI->>API: POST /api/login
  API->>S: login(email, password)
  S->>DB: SELECT ...
  DB-->>S: user row
  S-->>API: token
  API-->>UI: 200 { token }
```

### ASCII Graph (Fallback)

Keep it stable and layered:

```
[Frontend]  LoginForm.onSubmit
     |
     v
[API]       POST /api/login
     |
     v
[Service]   AuthService.login
     |
     v
[DB]        SELECT user WHERE email = ?
```
