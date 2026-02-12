// ---------------------------------------------------------------------------
// Zod schemas for the walkthrough JSON format.
// Mirrors the types in ./types.ts — keep in sync.
// Spec: docs/walkthrough-extension/walkthrough-format.md#L20
// ---------------------------------------------------------------------------

import { z } from "zod"

// ---- Primitives & small shared shapes ------------------------------------

/** 0-based position within a text document. */
export const PositionSchema = z.object({
  line: z.number().int().min(0),
  character: z.number().int().min(0),
})

/** 0-based range within a text document (start inclusive, end exclusive). */
export const RangeSchema = z.object({
  start: PositionSchema,
  end: PositionSchema,
})

// ---- Node ----------------------------------------------------------------

/** Discriminated kind for walkthrough graph nodes. */
export const NodeKindSchema = z.enum([
  "component",
  "route",
  "handler",
  "function",
  "query",
  "table",
  "job",
  "topic",
])

/** Symbol metadata attached to a node. */
export const SymbolInfoSchema = z.object({
  name: z.string().min(1),
  kind: z.string().optional(),
  containerName: z.string().optional(),
})

// ---- Node targets (editor guidance UX) -----------------------------------
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L43

/** A definition target – the primary declaration site of a symbol. */
export const NodeTargetDefinitionSchema = z.object({
  type: z.literal("definition"),
  file: z.string().min(1),
  range: RangeSchema,
  symbol: SymbolInfoSchema.optional(),
})

/** A call-site target – where another node invokes this one. */
export const NodeTargetCallsiteSchema = z.object({
  type: z.literal("callsite"),
  file: z.string().min(1),
  range: RangeSchema,
  edgeId: z.string().optional(),
  textSnippet: z.string().optional(),
})

/** A related location that provides useful context. */
export const NodeTargetRelatedSchema = z.object({
  type: z.literal("related"),
  file: z.string().min(1),
  range: RangeSchema,
  reason: z.string().min(1),
})

/** Discriminated union of all node target types. */
export const WalkthroughNodeTargetSchema = z.discriminatedUnion("type", [
  NodeTargetDefinitionSchema,
  NodeTargetCallsiteSchema,
  NodeTargetRelatedSchema,
])

/**
 * Fingerprint captured at generation time.
 * Used for drift detection.
 */
export const FingerprintSchema = z.object({
  textHash: z.string().min(1),
  gitBlob: z.string().optional(),
  rangeHash: z.string().optional(),
  createdAt: z.string().min(1),
  outgoingEdgeHash: z.string().optional(),
  incomingEdgeHash: z.string().optional(),
})

/** A single node in the walkthrough graph. */
export const WalkthroughNodeSchema = z.object({
  id: z.string().min(1),
  kind: NodeKindSchema,
  label: z.string().min(1),
  file: z.string().optional(),
  range: RangeSchema.optional(),
  symbol: SymbolInfoSchema.optional(),
  language: z.string().optional(),
  tags: z.array(z.string()).optional(),
  fingerprint: FingerprintSchema.optional(),
  // Editor guidance UX (optional, backwards compatible)
  targets: z.array(WalkthroughNodeTargetSchema).optional(),
  summaryMd: z.string().optional(),
})

// ---- Edge ----------------------------------------------------------------

/** The relationship an edge represents between two nodes. */
export const EdgeTypeSchema = z.enum([
  "calls",
  "renders",
  "handles",
  "queries",
  "writes",
  "publishes",
  "subscribes",
  "redirects",
  "validates",
  "maps",
])

/** Location evidence for a call-site. */
export const CallSiteEvidenceSchema = z.object({
  file: z.string().min(1),
  range: RangeSchema,
  textSnippet: z.string().optional(),
})

/** Symbol-resolution evidence linking two symbols. */
export const SymbolResolutionEvidenceSchema = z.object({
  fromSymbol: z.string().min(1),
  toSymbol: z.string().min(1),
})

/** Heuristic-based evidence with a confidence indicator. */
export const HeuristicEvidenceSchema = z.object({
  ruleId: z.string().min(1),
  confidence: z.string().min(1),
})

/** How an edge was derived (at least one field should be present). */
export const EdgeEvidenceSchema = z.object({
  callsite: CallSiteEvidenceSchema.optional(),
  symbolResolution: SymbolResolutionEvidenceSchema.optional(),
  heuristic: HeuristicEvidenceSchema.optional(),
})

/** A directed edge between two nodes. */
export const WalkthroughEdgeSchema = z.object({
  id: z.string().optional(),
  from: z.string().min(1),
  to: z.string().min(1),
  type: EdgeTypeSchema,
  evidence: EdgeEvidenceSchema.optional(),
})

// ---- Step ----------------------------------------------------------------

/** Focus mode for a walkthrough step. */
export const StepFocusModeSchema = z.enum(["definition", "callsite", "both"])

/** Focus configuration for a walkthrough step. */
export const StepFocusSchema = z.object({
  primaryNodeId: z.string().min(1),
  mode: StepFocusModeSchema.optional(),
})

/** Preferred target type for a substep. */
export const SubstepPreferTargetTypeSchema = z.enum(["definition", "callsite"])

/** A substep within a walkthrough step for granular navigation. */
export const SubstepSchema = z.object({
  title: z.string().optional(),
  nodeId: z.string().min(1),
  preferTargetType: SubstepPreferTargetTypeSchema.optional(),
})

/** An ordered walkthrough step (the narrated journey). */
export const WalkthroughStepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  nodeIds: z.array(z.string().min(1)).min(1),
  narrationMd: z.string().min(1),
  checkpoints: z.array(z.string()).optional(),
  // Editor guidance UX (optional, backwards compatible)
  focus: StepFocusSchema.optional(),
  substeps: z.array(SubstepSchema).optional(),
})

// ---- Top-level metadata --------------------------------------------------

/** Tool/model provenance for the walkthrough. */
export const CreatedBySchema = z.object({
  tool: z.string().min(1),
  model: z.string().optional(),
  extensionVersion: z.string().optional(),
})

/** Workspace fingerprint captured at generation time. */
export const WorkspaceFingerprintSchema = z.object({
  gitHead: z.string().optional(),
  lockfiles: z.record(z.string(), z.string()).optional(),
  tsconfig: z.string().optional(),
})

// ---- Analysis context (optional, advisory) -------------------------------

/** A candidate entry-point discovered during inventory. */
export const EntrypointCandidateSchema = z.object({
  kind: z.string().min(1),
  file: z.string().min(1),
  symbol: z.string().optional(),
  reason: z.string().optional(),
})

/** Lightweight workspace inventory captured at generation time. */
export const InventorySchema = z.object({
  languages: z.array(z.string()).optional(),
  frameworkHints: z.array(z.string()).optional(),
  entrypointCandidates: z.array(EntrypointCandidateSchema).optional(),
  dbHints: z.array(z.string()).optional(),
})

/** Summary statistics for the walkthrough graph. */
export const GraphStatsSchema = z.object({
  nodes: z.number().int().min(0),
  edges: z.number().int().min(0),
  maxDepth: z.number().int().min(0),
  entryCount: z.number().int().min(0),
})

/** Optional context payload for future re-analysis. */
export const AnalysisContextSchema = z.object({
  inventory: InventorySchema.optional(),
  graphStats: GraphStatsSchema.optional(),
  selectionRationale: z.string().optional(),
  sourceFiles: z.array(z.string()).optional(),
})

// ---- Top-level walkthrough -----------------------------------------------

/** Complete walkthrough JSON document. */
export const WalkthroughSchema = z.object({
  version: z.string().min(1),
  createdAt: z.string().min(1),
  createdBy: CreatedBySchema,
  prompt: z.string().min(1),
  workspaceFingerprint: WorkspaceFingerprintSchema.optional(),
  nodes: z.array(WalkthroughNodeSchema).min(1),
  edges: z.array(WalkthroughEdgeSchema),
  steps: z.array(WalkthroughStepSchema).min(1),
  analysisContext: AnalysisContextSchema.optional(),
})
