# Editor Guidance UX (Guided Navigation)

This spec extends the V1 walkthrough extension with a first-class, in-editor guidance experience.
The goal is that a walkthrough feels like a guided tour through real code: deterministic navigation,
clear context, and lightweight, accessible annotations.

Spec relationship:

- Walkthrough JSON remains canonical.
- The webview remains the place for the full narrative and diagram.
- The editor gets *focused, contextual* guidance: highlights, hover/peek notes, and step controls.

## Goals

- Make navigation feel intentional: users understand *why* a file opened at a location.
- Keep behavior deterministic: analysis produces targets; the extension renders and navigates.
- Reduce context switching: small step notes are available without leaving the code view.
- Be accessible and low-distraction: minimal animation, non-color cues, opt-out settings.

## Interaction Model (Single Source Of Truth)

The extension maintains a shared guidance state that drives all surfaces:

- Tree view selection
- Webview stepper selection
- Graph selection
- Editor decorations, hover content, CodeLens

State:

- `activeWalkthroughId`
- `activeStepId`
- `focusNodeId?`
- `focusTarget?` (a concrete navigation target)

Rules:

- Clicking a step selects the step and navigates to its focus target.
- Clicking a node selects `focusNodeId` and navigates to its primary target.
- Clicking an edge (in the graph) navigates to the best callsite target for that edge.
- Next/Prev is deterministic: it advances through a defined ordered list of focus targets.

## Walkthrough JSON Additions (Proposed)

These additions are optional fields in V1; the extension must handle older artifacts.
When present, they enable richer editor guidance.

### Node Targets

Add `targets?` to each node.

```ts
type WalkthroughNodeTarget =
  | {
      type: "definition";
      file: string;
      range: Range; // 0-based, VS Code API
      symbol?: { name: string; kind?: string; containerName?: string };
    }
  | {
      type: "callsite";
      file: string;
      range: Range;
      edgeId?: string;
      textSnippet?: string;
    }
  | {
      type: "related";
      file: string;
      range: Range;
      reason: string;
    };

interface WalkthroughNode {
  // existing fields
  file?: string;
  range?: Range;
  symbol?: { name: string; kind?: string; containerName?: string };

  // new
  targets?: WalkthroughNodeTarget[];
  summaryMd?: string; // 1-3 lines; safe for hover
}
```

Semantics:

- If `targets` exists, it is the preferred navigation source.
- If `targets` is absent, fall back to `file` + `range` and symbol lookup.

### Step Focus

Add an optional `focus` object to each step.

```ts
interface WalkthroughStep {
  // existing
  title: string;
  nodeIds: string[];
  narrationMd: string;

  // new
  focus?: {
    primaryNodeId: string;
    mode?: "definition" | "callsite" | "both";
  };

  // optional, for smoother progression within a step
  substeps?: {
    title?: string;
    nodeId: string;
    preferTargetType?: "definition" | "callsite";
  }[];
}
```

Semantics:

- `focus.primaryNodeId` defines the default focus when the step becomes active.
- If `substeps` is present, Next/Prev can advance through them *before* moving to the next step.

### Edge Identity (Optional)

If the artifact introduces stable edge IDs, the editor can attach callsite targets precisely.

```ts
interface WalkthroughEdge {
  id?: string;
  from: string;
  to: string;
  type: string;
  evidence?: {
    callsite?: { file: string; range: Range; textSnippet?: string };
  };
}
```

If `id` is absent, targets may refer to edges by `{ from, to, type }` matching.

## Editor UX

### Decorations

When a walkthrough is active:

- Focus target range: strong background highlight + gutter marker.
- Other nodes in the active step: subtle background highlight.
- Drift states:
  - `moved`: outline/stripe style distinct from `changed`.
  - `missing`: no range highlight; show status via hover/CodeLens and viewer badge.

Non-color cue requirement:

- All statuses must be distinguishable without color alone (gutter icon or border style).

### Hover + Peek

On hover over a highlighted range, show a compact Markdown hover:

- Step title + position (e.g. `Step 3/8`)
- Node label
- `node.summaryMd` if present; else a short excerpt derived from step narration
- Actions (commands): `Next`, `Prev`, `Open Viewer`, `Show In Graph`

Peek:

- Command: `Walkthrough: Peek Step Notes` shows full `steps[].narrationMd` in a peek view.

### CodeLens

On the focus node (definition target preferred):

- `Walkthrough: Step X/Y`
- `Next`, `Prev`
- `Open Viewer`
- `Show In Graph`

### Motion (Minimal)

- On focus change, apply a single, short pulse animation to the focus range.
- Must respect `prefers-reduced-motion` and an explicit extension setting.
- No continuous animations.

## Webview + Graph Round-Trip

- Clicking a graph node triggers the same selection + navigation as clicking the node in the tree.
- Clicking a graph edge navigates to the best available callsite target.
- The webview stepper and editor selection stay synchronized.

## Settings

- `opencodeWalkthrough.followCursor` (default: off)
  - When on, moving the cursor into a highlighted node range updates the active focus.
- `opencodeWalkthrough.enableFocusPulse` (default: on)
- `opencodeWalkthrough.showHoverNotes` (default: on)

## Performance

- Decorations update is incremental; do not recompute drift or symbol resolution on each cursor move.
- Cache resolved targets per node per session.
- Only attach hover providers when a walkthrough is active.

## Acceptance Checks

- Clicking any node from Tree or Graph:
  - opens the file and reveals the focus range
  - applies focus decoration
  - updates webview + tree selection state
- Next/Prev:
  - advances deterministically through focus targets (step focus, then optional substeps)
- Hover content:
  - appears on highlighted ranges and includes step info + actions
- Drift behavior:
  - `moved` nodes still navigate via symbol fallback; UI indicates moved
- Accessibility:
  - decoration styles include a non-color cue
  - focus pulse can be disabled and respects reduced motion
