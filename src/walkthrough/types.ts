// ---------------------------------------------------------------------------
// Walkthrough JSON schema – TypeScript types
// Spec: docs/walkthrough-extension/walkthrough-format.md#L20
//
// Pure types/interfaces only.  JSON validation lives in a separate module
// (task 1.2).  All line/character values are 0-based (VS Code convention).
// ---------------------------------------------------------------------------

// ---- Primitives & small shared shapes ------------------------------------

/** 0-based position within a text document. */
export interface Position {
  line: number
  character: number
}

/** 0-based range within a text document (start inclusive, end exclusive). */
export interface Range {
  start: Position
  end: Position
}

// ---- Node ----------------------------------------------------------------

/**
 * Discriminated kind for walkthrough graph nodes.
 * Extensible – new values can be added without a breaking schema change.
 */
export type NodeKind =
  | "component"
  | "route"
  | "handler"
  | "function"
  | "query"
  | "table"
  | "job"
  | "topic"

/** Symbol metadata attached to a node. */
export interface SymbolInfo {
  name: string
  kind?: string
  containerName?: string
}

// ---- Node targets (editor guidance UX) -----------------------------------
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L43

/** A definition target – the primary declaration site of a symbol. */
export interface WalkthroughNodeTargetDefinition {
  type: "definition"
  file: string
  range: Range
  symbol?: SymbolInfo
}

/** A call-site target – where another node invokes this one. */
export interface WalkthroughNodeTargetCallsite {
  type: "callsite"
  file: string
  range: Range
  /** Stable edge ID this callsite corresponds to. */
  edgeId?: string
  textSnippet?: string
}

/** A related location that provides useful context. */
export interface WalkthroughNodeTargetRelated {
  type: "related"
  file: string
  range: Range
  /** Why this location is relevant. */
  reason: string
}

/**
 * Union of all node target types.
 * When present on a node, targets are the preferred navigation source;
 * when absent the extension falls back to `node.file` + `node.range`.
 */
export type WalkthroughNodeTarget =
  | WalkthroughNodeTargetDefinition
  | WalkthroughNodeTargetCallsite
  | WalkthroughNodeTargetRelated

/**
 * Fingerprint captured at generation time.
 * Used for drift detection (unchanged / changed / moved / missing / flow_changed).
 */
export interface Fingerprint {
  /** Hash of normalised symbol text (whitespace-insensitive). */
  textHash: string
  /** Git blob hash if the file is committed. */
  gitBlob?: string
  /** Hash of the original range text. */
  rangeHash?: string
  /** ISO timestamp when the fingerprint was captured. */
  createdAt: string
  /** Hash of outgoing edges discovered via programmatic tooling. */
  outgoingEdgeHash?: string
  /** Hash of incoming edges (optional; can be expensive). */
  incomingEdgeHash?: string
}

/** A single node in the walkthrough graph. */
export interface WalkthroughNode {
  /** Stable ID unique within this walkthrough. */
  id: string
  kind: NodeKind
  /** Display label shown in the viewer and tree. */
  label: string
  /** Repo-relative file path. */
  file?: string
  /** 0-based range within `file`. */
  range?: Range
  symbol?: SymbolInfo
  /** Source language of the node (e.g. "typescript", "python"). */
  language?: string
  /** Free-form tags for grouping (e.g. "frontend", "api", "db"). */
  tags?: string[]
  /** Fingerprint stored at generation time for drift detection. */
  fingerprint?: Fingerprint

  // -- Editor guidance UX (optional) --
  // Spec: docs/walkthrough-extension/editor-guidance-ux.md#L43

  /**
   * Preferred navigation targets for this node.
   * When present, these override `file` + `range` for navigation.
   */
  targets?: WalkthroughNodeTarget[]
  /** 1-3 line Markdown summary, safe for hover display. */
  summaryMd?: string
}

// ---- Edge ----------------------------------------------------------------

/** The relationship an edge represents between two nodes. */
export type EdgeType =
  | "calls"
  | "renders"
  | "handles"
  | "queries"
  | "writes"
  | "publishes"
  | "subscribes"
  | "redirects"
  | "validates"
  | "maps"

/** Location evidence for a call-site. */
export interface CallSiteEvidence {
  file: string
  range: Range
  textSnippet?: string
}

/** Symbol-resolution evidence linking two symbols. */
export interface SymbolResolutionEvidence {
  fromSymbol: string
  toSymbol: string
}

/** Heuristic-based evidence with a confidence indicator. */
export interface HeuristicEvidence {
  ruleId: string
  confidence: string
}

/** How an edge was derived (at least one field should be present). */
export interface EdgeEvidence {
  callsite?: CallSiteEvidence
  symbolResolution?: SymbolResolutionEvidence
  heuristic?: HeuristicEvidence
}

/** A directed edge between two nodes. */
export interface WalkthroughEdge {
  /**
   * Stable edge ID (optional).
   * When present, callsite targets can refer to edges precisely via `edgeId`.
   * Spec: docs/walkthrough-extension/editor-guidance-ux.md#L122
   */
  id?: string
  /** Source node ID. */
  from: string
  /** Target node ID. */
  to: string
  type: EdgeType
  /** How this edge was discovered/derived. */
  evidence?: EdgeEvidence
}

// ---- Step ----------------------------------------------------------------

// -- Step focus & substeps (editor guidance UX) --
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L43

/** Focus configuration for a walkthrough step. */
export interface StepFocus {
  /** Node ID to focus when this step becomes active. */
  primaryNodeId: string
  /** Which target type to prefer: definition, callsite, or both. */
  mode?: "definition" | "callsite" | "both"
}

/** A substep within a walkthrough step for granular navigation. */
export interface Substep {
  /** Optional display title for this substep. */
  title?: string
  /** Node to navigate to for this substep. */
  nodeId: string
  /** Preferred target type for navigation. */
  preferTargetType?: "definition" | "callsite"
}

/** An ordered walkthrough step (the narrated journey). */
export interface WalkthroughStep {
  /** Stable step ID. */
  id: string
  title: string
  /** Node IDs involved in this step. */
  nodeIds: string[]
  /** Markdown narration for this step. */
  narrationMd: string
  /** Small verifiable statements (expected behaviour). */
  checkpoints?: string[]

  // -- Editor guidance UX (optional) --

  /**
   * Focus configuration: defines the default focus target when this step
   * becomes active.
   */
  focus?: StepFocus
  /**
   * Optional substeps for smoother progression within a step.
   * Next/Prev can advance through these before moving to the next step.
   */
  substeps?: Substep[]
}

// ---- Top-level metadata --------------------------------------------------

/** Tool/model provenance for the walkthrough. */
export interface CreatedBy {
  tool: string
  model?: string
  extensionVersion?: string
}

/** Workspace fingerprint captured at generation time. */
export interface WorkspaceFingerprint {
  gitHead?: string
  lockfiles?: Record<string, string>
  tsconfig?: string
}

// ---- Analysis context (optional, advisory) -------------------------------

/** A candidate entry-point discovered during inventory. */
export interface EntrypointCandidate {
  kind: string
  file: string
  symbol?: string
  reason?: string
}

/** Lightweight workspace inventory captured at generation time. */
export interface Inventory {
  languages?: string[]
  frameworkHints?: string[]
  entrypointCandidates?: EntrypointCandidate[]
  dbHints?: string[]
}

/** Summary statistics for the walkthrough graph. */
export interface GraphStats {
  nodes: number
  edges: number
  maxDepth: number
  entryCount: number
}

/**
 * Optional context payload to support future re-analysis.
 * Advisory only – the extension uses programmatic navigation and drift
 * detection regardless of this data.
 */
export interface AnalysisContext {
  inventory?: Inventory
  graphStats?: GraphStats
  /** Why these particular nodes/steps were chosen. */
  selectionRationale?: string
  /** Repo-relative files the walkthrough depends on most. */
  sourceFiles?: string[]
}

// ---- Top-level walkthrough -----------------------------------------------

/** Complete walkthrough JSON document. */
export interface Walkthrough {
  /** Format version string. */
  version: string
  /** ISO timestamp. */
  createdAt: string
  createdBy: CreatedBy
  /** The user prompt used to generate this walkthrough. */
  prompt: string
  workspaceFingerprint?: WorkspaceFingerprint
  /** Nodes in the walkthrough graph. */
  nodes: WalkthroughNode[]
  /** Directed edges between nodes. */
  edges: WalkthroughEdge[]
  /** Ordered walkthrough steps. */
  steps: WalkthroughStep[]
  /** Optional context for re-analysis. */
  analysisContext?: AnalysisContext
}

// ---- Drift status (runtime, not persisted in the JSON) -------------------

/**
 * Drift status computed by the extension when a walkthrough is opened.
 * Spec: docs/walkthrough-extension/walkthrough-format.md#L63
 */
export type DriftStatus =
  | "unchanged"
  | "changed"
  | "moved"
  | "missing"
  | "flow_changed"
