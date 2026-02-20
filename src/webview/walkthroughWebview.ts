// ---------------------------------------------------------------------------
// WalkthroughWebview – opens a VS Code WebviewPanel to render a walkthrough
// with Mermaid flowchart and stepper navigation.
//
// Spec: docs/walkthrough-extension/extension-architecture.md#L13
//       docs/walkthrough-extension/v1-scope.md#L10-L11
//       docs/walkthrough-extension/walkthrough-format.md#L104
//       docs/walkthrough-extension/walkthrough-format.md#L153
//
// Architecture:
//   - Extension host: manages panel lifecycle, builds HTML, handles messages.
//   - Webview: renders Mermaid chart + stepper, sends Next/Prev messages.
//   - Mermaid JS is loaded from a local file via asWebviewUri (no CDN).
//   - CSP is strict: only script-src from nonce, style-src from nonce.
// ---------------------------------------------------------------------------

import * as vscode from "vscode"
import type { Walkthrough, WalkthroughStep } from "../walkthrough/types.js"
import type { DriftReport } from "../walkthrough/drift.js"
import type { ReanalysisSignal } from "../walkthrough/reanalysis.js"
import type { FallbackDetection } from "../walkthrough/fallback.js"
import { generateMermaidFlowchart } from "./mermaidGraph.js"
import { renderMarkdown } from "./renderMarkdown.js"
import { logInfo } from "../log.js"

// ---- Message types (extension ↔ webview) ----------------------------------

/** Messages sent FROM the webview TO the extension host. */
export type WebviewToExtMessage =
  | { type: "ready" }
  | { type: "nodeClick"; nodeId: string }
  | { type: "edgeClick"; from: string; to: string; edgeIndex: number }
  | { type: "stepChange"; direction: "next" | "prev" }

/** Messages sent FROM the extension host TO the webview. */
export type ExtToWebviewMessage =
  | { type: "init"; payload: InitPayload }
  | { type: "updateStep"; payload: StepPayload }
  | { type: "highlightNode"; nodeId: string }

/** Serialised edge info sent to the webview for click handling. */
export interface EdgePayload {
  from: string
  to: string
  type: string
}

/** Serialised per-node drift info sent to the webview. */
export interface NodeDriftPayload {
  nodeId: string
  status: string // DriftStatus
  detail: string
}

/** Serialised reanalysis signal sent to the webview. */
export interface ReanalysisPayload {
  reanalysisNeeded: boolean
  triggers: string[] // ReanalysisTrigger[]
}

/** Serialised fallback detection sent to the webview. */
export interface FallbackPayload {
  fallbackMode: boolean
  reasons: string[] // FallbackReason[]
  heuristicEdgeCount: number
}

export interface InitPayload {
  walkthroughName: string
  mermaidSyntax: string
  steps: StepPayload[]
  edges: EdgePayload[]
  currentStepIndex: number
  totalSteps: number
  /** Per-node drift statuses (empty when no drift was computed). */
  nodeDrift: NodeDriftPayload[]
  /** Reanalysis signal (null when no drift was computed). */
  reanalysis: ReanalysisPayload | null
  /** Fallback/heuristic mode detection (null when not computed). */
  fallback: FallbackPayload | null
}

export interface StepPayload {
  index: number
  id: string
  title: string
  narrationHtml: string
  nodeIds: string[]
  totalSteps: number
}

// ---- WalkthroughWebview ---------------------------------------------------

export class WalkthroughWebview implements vscode.Disposable {
  private _panel: vscode.WebviewPanel | undefined
  private _walkthrough: Walkthrough | undefined
  private _walkthroughName: string = ""
  private _currentStepIndex: number = 0
  private _disposables: vscode.Disposable[] = []
  private _extensionUri: vscode.Uri
  private _driftReport: DriftReport | undefined
  private _reanalysis: ReanalysisSignal | undefined
  private _fallback: FallbackDetection | undefined

  /** Fired when the webview receives a message. Useful for testing. */
  private _onDidReceiveMessage = new vscode.EventEmitter<WebviewToExtMessage>()
  readonly onDidReceiveMessage: vscode.Event<WebviewToExtMessage> =
    this._onDidReceiveMessage.event

  constructor(extensionUri: vscode.Uri) {
    this._extensionUri = extensionUri
  }

  // ---- Public API ---------------------------------------------------------

  /** The current step index (0-based). Exposed for testing. */
  get currentStepIndex(): number {
    return this._currentStepIndex
  }

  /** Whether the panel is currently visible. */
  get isOpen(): boolean {
    return this._panel !== undefined
  }

  /** The underlying webview panel (for testing). */
  get panel(): vscode.WebviewPanel | undefined {
    return this._panel
  }

  /** The currently loaded walkthrough (for message handling in extension host). */
  get walkthrough(): Walkthrough | undefined {
    return this._walkthrough
  }

  /**
   * Open (or reveal) the webview panel for a walkthrough.
   *
   * @param walkthrough - The parsed walkthrough data.
   * @param name - Display name for the panel title.
   * @param drift - Optional pre-computed drift report (per-node statuses).
   * @param reanalysis - Optional pre-computed reanalysis signal.
   * @param fallback - Optional pre-computed fallback/heuristic mode detection.
   */
  open(
    walkthrough: Walkthrough,
    name: string,
    drift?: DriftReport,
    reanalysis?: ReanalysisSignal,
    fallback?: FallbackDetection,
  ): void {
    this._walkthrough = walkthrough
    this._walkthroughName = name
    this._currentStepIndex = 0
    this._driftReport = drift
    this._reanalysis = reanalysis
    this._fallback = fallback

    if (this._panel) {
      // Re-use existing panel in the main editor column
      this._panel.reveal(vscode.ViewColumn.One)
      this._sendInit()
      this._hideSidebar()
      return
    }

    this._panel = vscode.window.createWebviewPanel(
      "crumbpath.walkthrough",
      `Walkthrough: ${name}`,
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          // Allow loading from dist/ (bundled extension + vendored mermaid)
          vscode.Uri.joinPath(this._extensionUri, "dist"),
        ],
      },
    )

    // Set the HTML content
    this._panel.webview.html = this._buildHtml(this._panel.webview)

    // Listen for messages from the webview
    this._panel.webview.onDidReceiveMessage(
      (msg: WebviewToExtMessage) => this._handleMessage(msg),
      undefined,
      this._disposables,
    )

    // Clean up on panel dispose
    this._panel.onDidDispose(
      () => {
        this._panel = undefined
      },
      undefined,
      this._disposables,
    )

    logInfo(`WalkthroughWebview: opened panel for "${name}"`)

    // Hide sidebar to give the viewer full width
    this._hideSidebar()
  }

  dispose(): void {
    this._panel?.dispose()
    this._panel = undefined
    for (const d of this._disposables) {
      d.dispose()
    }
    this._disposables = []
    this._onDidReceiveMessage.dispose()
  }

  /**
   * Send a highlight-node message to the webview so the Mermaid diagram
   * visually marks the given node as active.
   */
  highlightNode(nodeId: string): void {
    if (!this._panel) return
    void this._panel.webview.postMessage({
      type: "highlightNode",
      nodeId,
    } satisfies ExtToWebviewMessage)
  }

  // ---- Private: sidebar management -----------------------------------------

  /**
   * Hide the sidebar to maximise viewer space. Uses a reversible VS Code
   * command — the user can re-open the sidebar at any time with the
   * Activity Bar or Ctrl/Cmd+B. We close unconditionally because there is
   * no reliable API to detect current sidebar visibility, and
   * `closeSidebar` is a no-op when the sidebar is already hidden.
   */
  private _hideSidebar(): void {
    void vscode.commands.executeCommand("workbench.action.closeSidebar")
  }

  // ---- Private: message handling ------------------------------------------

  private _handleMessage(msg: WebviewToExtMessage): void {
    this._onDidReceiveMessage.fire(msg)

    switch (msg.type) {
      case "ready":
        logInfo("WalkthroughWebview: webview ready")
        this._sendInit()
        break
      case "stepChange":
        this._handleStepChange(msg.direction)
        break
      case "nodeClick":
        logInfo(`WalkthroughWebview: nodeClick — ${msg.nodeId}`)
        // Navigation is handled by the extension host (see extension.ts)
        break
      case "edgeClick":
        logInfo(`WalkthroughWebview: edgeClick — ${msg.from} -> ${msg.to}`)
        // Edge navigation is handled by the extension host (see extension.ts)
        break
    }
  }

  private _handleStepChange(direction: "next" | "prev"): void {
    if (!this._walkthrough) return

    const totalSteps = this._walkthrough.steps.length
    if (direction === "next" && this._currentStepIndex < totalSteps - 1) {
      this._currentStepIndex++
    } else if (direction === "prev" && this._currentStepIndex > 0) {
      this._currentStepIndex--
    }

    this._sendStepUpdate()
    logInfo(
      `WalkthroughWebview: step ${this._currentStepIndex + 1}/${totalSteps}`,
    )
  }

  // ---- Private: send messages to webview ----------------------------------

  private _sendInit(): void {
    if (!this._panel || !this._walkthrough) return

    const steps = this._walkthrough.steps.map((s, i) =>
      this._buildStepPayload(s, i),
    )

    // Serialise drift data for the webview
    const nodeDrift: NodeDriftPayload[] = []
    if (this._driftReport) {
      for (const [nodeId, result] of this._driftReport) {
        nodeDrift.push({
          nodeId,
          status: result.status,
          detail: result.detail,
        })
      }
    }

    const reanalysis: ReanalysisPayload | null = this._reanalysis
      ? {
          reanalysisNeeded: this._reanalysis.reanalysisNeeded,
          triggers: [...this._reanalysis.triggers],
        }
      : null

    const fallback: FallbackPayload | null = this._fallback
      ? {
          fallbackMode: this._fallback.fallbackMode,
          reasons: [...this._fallback.reasons],
          heuristicEdgeCount: this._fallback.heuristicEdgeIds.length,
        }
      : null

    const payload: InitPayload = {
      walkthroughName: this._walkthroughName,
      mermaidSyntax: generateMermaidFlowchart(
        this._walkthrough.nodes,
        this._walkthrough.edges,
      ),
      steps,
      edges: this._walkthrough.edges.map((e) => ({
        from: e.from,
        to: e.to,
        type: e.type,
      })),
      currentStepIndex: this._currentStepIndex,
      totalSteps: this._walkthrough.steps.length,
      nodeDrift,
      reanalysis,
      fallback,
    }

    void this._panel.webview.postMessage({
      type: "init",
      payload,
    } satisfies ExtToWebviewMessage)
  }

  private _sendStepUpdate(): void {
    if (!this._panel || !this._walkthrough) return

    const step = this._walkthrough.steps[this._currentStepIndex]
    if (!step) return

    void this._panel.webview.postMessage({
      type: "updateStep",
      payload: this._buildStepPayload(step, this._currentStepIndex),
    } satisfies ExtToWebviewMessage)
  }

  private _buildStepPayload(
    step: WalkthroughStep,
    index: number,
  ): StepPayload {
    return {
      index,
      id: step.id,
      title: step.title,
      narrationHtml: renderMarkdown(step.narrationMd),
      nodeIds: step.nodeIds,
      totalSteps: this._walkthrough?.steps.length ?? 0,
    }
  }

  // ---- Private: HTML generation -------------------------------------------

  private _buildHtml(webview: vscode.Webview): string {
    // Generate a nonce for CSP
    const nonce = getNonce()

    // Resolve the local mermaid script URI (vendored into dist/ by esbuild.js)
    const mermaidUri = webview.asWebviewUri(
      vscode.Uri.joinPath(
        this._extensionUri,
        "dist",
        "mermaid.min.js",
      ),
    )

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none';
             script-src 'nonce-${nonce}';
             style-src 'nonce-${nonce}';
             img-src data:;
             font-src 'none';">
  <title>Walkthrough Viewer</title>
  <style nonce="${nonce}">
    :root {
      --bg: var(--vscode-editor-background, #1e1e1e);
      --fg: var(--vscode-editor-foreground, #d4d4d4);
      --border: var(--vscode-panel-border, #3c3c3c);
      --accent: var(--vscode-textLink-foreground, #569cd6);
      --btn-bg: var(--vscode-button-background, #0e639c);
      --btn-fg: var(--vscode-button-foreground, #ffffff);
      --btn-hover: var(--vscode-button-hoverBackground, #1177bb);
      --badge-bg: var(--vscode-badge-background, #4d4d4d);
      --badge-fg: var(--vscode-badge-foreground, #ffffff);
      --code-bg: var(--vscode-textCodeBlock-background, #2d2d2d);
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      background: var(--bg);
      color: var(--fg);
      font-family: var(--vscode-font-family, system-ui, sans-serif);
      font-size: var(--vscode-font-size, 13px);
      line-height: 1.5;
      padding: 16px;
    }

    h1 {
      font-size: 1.4em;
      margin-bottom: 12px;
      font-weight: 500;
    }

    /* ---- Graph area ---- */
    #mermaid-container {
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 16px;
      margin-bottom: 20px;
      overflow-x: auto;
      min-height: 80px;
    }
    #mermaid-container svg {
      max-width: 100%;
      height: auto;
    }
    /* ---- Stepper ---- */
    .stepper {
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 16px;
    }
    .stepper-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }
    .stepper-title {
      font-size: 1.1em;
      font-weight: 600;
    }
    .stepper-header-right {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .stepper-badge {
      background: var(--badge-bg);
      color: var(--badge-fg);
      padding: 2px 8px;
      border-radius: 10px;
      font-size: 0.8em;
      font-weight: 500;
    }

    .stepper-header-nav {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .stepper-header-nav button {
      background: var(--btn-bg);
      color: var(--btn-fg);
      border: 1px solid var(--btn-bg);
      padding: 4px 10px;
      cursor: pointer;
      border-radius: 999px;
      font-size: 0.85em;
      line-height: 1;
    }
    .stepper-header-nav button:hover:not(:disabled) {
      background: var(--btn-hover);
      border-color: var(--btn-hover);
    }
    .stepper-header-nav button:disabled {
      opacity: 0.4;
      cursor: default;
    }
    .stepper-narration {
      margin-bottom: 16px;
      line-height: 1.6;
    }
    .stepper-narration code {
      background: var(--code-bg);
      padding: 1px 4px;
      border-radius: 3px;
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 0.92em;
    }
    .stepper-narration pre {
      background: var(--code-bg);
      padding: 8px 12px;
      border-radius: 4px;
      overflow-x: auto;
      margin: 8px 0;
    }
    .stepper-narration p { margin-bottom: 8px; }
    .stepper-narration ul, .stepper-narration ol { margin: 8px 0 8px 20px; }

    .stepper-nodes {
      font-size: 0.85em;
      color: var(--accent);
      margin-bottom: 12px;
    }
    .stepper-nodes span {
      cursor: pointer;
      text-decoration: underline;
      margin-right: 8px;
    }
    .stepper-nodes span:hover {
      opacity: 0.8;
    }

    /* bottom nav removed (buttons live in header) */

    /* ---- Drift badges ---- */
    .drift-badge {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 8px;
      font-size: 0.75em;
      font-weight: 600;
      margin-left: 6px;
      vertical-align: middle;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .drift-badge[data-status="unchanged"] {
      background: var(--vscode-testing-iconPassed, #388a34);
      color: #fff;
    }
    .drift-badge[data-status="changed"] {
      background: var(--vscode-testing-iconFailed, #f14c4c);
      color: #fff;
    }
    .drift-badge[data-status="moved"] {
      background: var(--vscode-editorWarning-foreground, #cca700);
      color: #000;
    }
    .drift-badge[data-status="missing"] {
      background: var(--vscode-errorForeground, #f85149);
      color: #fff;
      text-decoration: line-through;
    }
    .drift-badge[data-status="flow_changed"] {
      background: var(--vscode-editorInfo-foreground, #3794ff);
      color: #fff;
    }

    /* ---- Reanalysis banner ---- */
    .reanalysis-banner {
      display: none;
      background: var(--vscode-inputValidation-warningBackground, #352a05);
      border: 1px solid var(--vscode-inputValidation-warningBorder, #9d8500);
      border-radius: 4px;
      padding: 10px 14px;
      margin-bottom: 16px;
      font-size: 0.9em;
      line-height: 1.5;
    }
    .reanalysis-banner.visible {
      display: block;
    }
    .reanalysis-banner strong {
      color: var(--vscode-editorWarning-foreground, #cca700);
    }
    .reanalysis-triggers {
      margin-top: 4px;
      font-size: 0.85em;
      opacity: 0.85;
    }

    /* ---- Heuristic fallback banner ---- */
    .heuristic-banner {
      display: none;
      background: var(--vscode-inputValidation-infoBackground, #063b49);
      border: 1px solid var(--vscode-inputValidation-infoBorder, #007acc);
      border-radius: 4px;
      padding: 10px 14px;
      margin-bottom: 16px;
      font-size: 0.9em;
      line-height: 1.5;
    }
    .heuristic-banner.visible {
      display: block;
    }
    .heuristic-banner strong {
      color: var(--vscode-textLink-foreground, #569cd6);
    }
    .heuristic-details {
      margin-top: 4px;
      font-size: 0.85em;
      opacity: 0.85;
    }

    /* ---- Active node highlight in Mermaid SVG ---- */
    #mermaid-container svg g.node.crumbpath-active > rect,
    #mermaid-container svg g.node.crumbpath-active > polygon,
    #mermaid-container svg g.node.crumbpath-active > circle,
    #mermaid-container svg g.node.crumbpath-active > ellipse,
    #mermaid-container svg g.node.crumbpath-active > path {
      stroke: var(--vscode-focusBorder, #007fd4) !important;
      stroke-width: 2.5px !important;
      filter: drop-shadow(0 0 6px color-mix(in srgb, var(--vscode-focusBorder, #007fd4) 50%, transparent));
    }
    #mermaid-container svg g.node.crumbpath-active .nodeLabel {
      font-weight: 700 !important;
    }
  </style>
</head>
<body>
  <h1 id="title">Walkthrough</h1>

  <div id="reanalysis-banner" class="reanalysis-banner">
    <strong>&#9888; Walkthrough may be stale — full re-analysis recommended</strong>
    <div class="reanalysis-triggers" id="reanalysis-triggers"></div>
  </div>

  <div id="heuristic-banner" class="heuristic-banner">
    <strong>&#128300; Heuristic analysis</strong> — Some edges were inferred
    heuristically (low confidence). These edges are render-only and are
    excluded from drift scoring and reanalysis triggers.
    <div class="heuristic-details" id="heuristic-details"></div>
  </div>

  <div id="mermaid-container">
    <div id="mermaid-graph"></div>
  </div>

  <div class="stepper">
    <div class="stepper-header">
      <span class="stepper-title" id="step-title">—</span>
      <div class="stepper-header-right">
        <span class="stepper-badge" id="step-badge">0 / 0</span>
        <div class="stepper-header-nav">
          <button id="btn-prev" disabled title="Previous">Previous</button>
          <button id="btn-next" disabled title="Next">Next</button>
        </div>
      </div>
    </div>
    <div class="stepper-narration" id="step-narration"></div>
    <div class="stepper-nodes" id="step-nodes"></div>
  </div>

  <script nonce="${nonce}" src="${mermaidUri}"></script>
  <script nonce="${nonce}">
    // ---- State ----
    const vscode = acquireVsCodeApi();
    let state = { steps: [], edges: [], currentStepIndex: 0, nodeDrift: {}, reanalysis: null, fallback: null };
    // Mermaid-only view (ASCII removed)

    // ---- Elements ----
    const elTitle        = document.getElementById("title");
    const elMermaid      = document.getElementById("mermaid-container");
    const elMermaidGraph = document.getElementById("mermaid-graph");
    const elStepTitle    = document.getElementById("step-title");
    const elStepBadge    = document.getElementById("step-badge");
    const elStepNarr     = document.getElementById("step-narration");
    const elStepNodes    = document.getElementById("step-nodes");
    const elBtnPrev      = document.getElementById("btn-prev");
    const elBtnNext      = document.getElementById("btn-next");
    const elBanner       = document.getElementById("reanalysis-banner");
    const elTriggers     = document.getElementById("reanalysis-triggers");
    const elHeuristicBanner  = document.getElementById("heuristic-banner");
    const elHeuristicDetails = document.getElementById("heuristic-details");

    // ---- Mermaid init ----
    mermaid.initialize({
      startOnLoad: false,
      theme: "dark",
      flowchart: { htmlLabels: true, curve: "basis" },
      securityLevel: "strict",
    });

    // ---- Message handlers ----
    window.addEventListener("message", async (event) => {
      const msg = event.data;
      if (msg.type === "init") {
        await handleInit(msg.payload);
      } else if (msg.type === "updateStep") {
        handleUpdateStep(msg.payload);
      } else if (msg.type === "highlightNode") {
        highlightActiveNode(msg.nodeId);
      }
    });

    async function handleInit(payload) {
      elTitle.textContent = "Walkthrough: " + payload.walkthroughName;
      state.steps = payload.steps;
      state.edges = payload.edges || [];
      state.currentStepIndex = payload.currentStepIndex;

      // Store drift data as a lookup by nodeId
      state.nodeDrift = {};
      if (payload.nodeDrift) {
        for (const d of payload.nodeDrift) {
          state.nodeDrift[d.nodeId] = d;
        }
      }
      state.reanalysis = payload.reanalysis || null;
      state.fallback = payload.fallback || null;

      // Show/hide reanalysis banner
      if (state.reanalysis && state.reanalysis.reanalysisNeeded) {
        elBanner.classList.add("visible");
        const triggerLabels = {
          node_drift_ratio: "High node drift ratio",
          broken_edges: "Broken edges detected",
          critical_break: "Critical node/edge break",
        };
        const labels = (state.reanalysis.triggers || [])
          .map(function(t) { return triggerLabels[t] || t; });
        elTriggers.textContent = "Triggers: " + labels.join(", ");
      } else {
        elBanner.classList.remove("visible");
        elTriggers.textContent = "";
      }

      // Show/hide heuristic fallback banner (persistent when in fallback mode)
      if (state.fallback && state.fallback.fallbackMode) {
        elHeuristicBanner.classList.add("visible");
        var reasonLabels = {
          heuristic_edges: "Contains heuristic edges",
          missing_language_services: "Language services unavailable",
        };
        var rLabels = (state.fallback.reasons || [])
          .map(function(r) { return reasonLabels[r] || r; });
        var detail = rLabels.join(", ");
        if (state.fallback.heuristicEdgeCount > 0) {
          detail += " (" + state.fallback.heuristicEdgeCount + " heuristic edge(s))";
        }
        elHeuristicDetails.textContent = detail;
      } else {
        elHeuristicBanner.classList.remove("visible");
        elHeuristicDetails.textContent = "";
      }

      // Render mermaid
      try {
        const { svg } = await mermaid.render("graph-svg", payload.mermaidSyntax);
        elMermaidGraph.innerHTML = svg;
        attachGraphClickHandlers();
      } catch (err) {
        elMermaidGraph.textContent = "Failed to render graph: " + err.message;
      }

      // Show current step
      if (state.steps.length > 0) {
        displayStep(state.steps[state.currentStepIndex]);
      }

      updateNavButtons();
    }

    function handleUpdateStep(payload) {
      state.currentStepIndex = payload.index;
      displayStep(payload);
      updateNavButtons();
    }

    function displayStep(step) {
      elStepTitle.textContent = step.title;
      elStepBadge.textContent = (step.index + 1) + " / " + step.totalSteps;
      elStepNarr.innerHTML = step.narrationHtml;

      // Render clickable node IDs with drift badges
      elStepNodes.innerHTML = "";
      for (const nodeId of step.nodeIds) {
        const span = document.createElement("span");
        span.textContent = nodeId;
        span.addEventListener("click", () => {
          vscode.postMessage({ type: "nodeClick", nodeId: nodeId });
        });
        elStepNodes.appendChild(span);

        // Append drift status badge if drift data is available
        const drift = state.nodeDrift[nodeId];
        if (drift && drift.status !== "unchanged") {
          const badge = document.createElement("span");
          badge.className = "drift-badge";
          badge.setAttribute("data-status", drift.status);
          badge.textContent = drift.status;
          badge.title = drift.detail || drift.status;
          elStepNodes.appendChild(badge);
        }
      }
    }

    function updateNavButtons() {
      const total = state.steps.length;
      const idx = state.currentStepIndex;
      elBtnPrev.disabled = idx <= 0;
      elBtnNext.disabled = idx >= total - 1;
    }

    // ---- Button handlers ----
    elBtnPrev.addEventListener("click", () => {
      vscode.postMessage({ type: "stepChange", direction: "prev" });
    });

    elBtnNext.addEventListener("click", () => {
      vscode.postMessage({ type: "stepChange", direction: "next" });
    });

    // Mermaid-only view (no toggle)

    // ---- Mermaid node highlight ----
    // Adds/removes the "crumbpath-active" CSS class on SVG node groups.
    function highlightActiveNode(nodeId) {
      const svgEl = elMermaidGraph.querySelector("svg");
      if (!svgEl) return;

      // Remove previous highlight
      svgEl.querySelectorAll("g.node.crumbpath-active").forEach((el) => {
        el.classList.remove("crumbpath-active");
      });

      if (!nodeId) return;

      // Find the matching node group by stripping Mermaid's id decoration
      svgEl.querySelectorAll("g.node").forEach((el) => {
        const rawId = el.id || "";
        const cleanId = rawId.replace(/^flowchart-/, "").replace(/-\\d+$/, "");
        if (cleanId === nodeId) {
          el.classList.add("crumbpath-active");
        }
      });
    }

    // ---- Graph click handlers ----
    // Attach click handlers to Mermaid SVG nodes and edges after rendering.
    function attachGraphClickHandlers() {
      const svgEl = elMermaidGraph.querySelector("svg");
      if (!svgEl) return;

      // Node clicks: Mermaid renders nodes as <g> with class "node".
      // The node ID is in the "id" attribute of the <g>.
      svgEl.querySelectorAll("g.node").forEach((nodeEl) => {
        nodeEl.style.cursor = "pointer";
        nodeEl.addEventListener("click", (e) => {
          e.stopPropagation();
          // Mermaid uses the node ID as the <g> id, possibly with a prefix
          const rawId = nodeEl.id || "";
          // Strip any "flowchart-" prefix and "-N" suffix Mermaid may add
          const nodeId = rawId.replace(/^flowchart-/, "").replace(/-\\d+$/, "");
          if (nodeId) {
            highlightActiveNode(nodeId);
            vscode.postMessage({ type: "nodeClick", nodeId: nodeId });
          }
        });
      });

      // Edge clicks: Mermaid renders edges as <g> with class "edgePath".
      // We match edges by their index order in the SVG (same as walkthrough edge order).
      const edgePaths = svgEl.querySelectorAll("g.edgePath");
      edgePaths.forEach((edgeEl, idx) => {
        edgeEl.style.cursor = "pointer";
        edgeEl.addEventListener("click", (e) => {
          e.stopPropagation();
          const edge = state.edges[idx];
          if (edge) {
            vscode.postMessage({
              type: "edgeClick",
              from: edge.from,
              to: edge.to,
              edgeIndex: idx,
            });
          }
        });
      });
    }

    // ---- Notify host that webview is ready ----
    vscode.postMessage({ type: "ready" });
  </script>
</body>
</html>`
  }
}

// ---- Utility --------------------------------------------------------------

/** Generate a random nonce for CSP. */
function getNonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  let result = ""
  for (let i = 0; i < 32; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return result
}
