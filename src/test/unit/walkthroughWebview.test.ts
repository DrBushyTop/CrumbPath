// ---------------------------------------------------------------------------
// Unit tests: WalkthroughWebview – panel creation, step navigation,
// message handling, and round-trip message types.
//
// Uses the vscode mock. We test the state management logic
// (step index changes, message routing) rather than actual DOM rendering.
//
// Spec: docs/walkthrough-extension/verification-plan.md#L67
//       docs/walkthrough-extension/editor-guidance-ux.md#L184
// ---------------------------------------------------------------------------

import { describe, it, expect, beforeEach } from "vitest"
import * as vscode from "vscode"
import { WalkthroughWebview } from "../../webview/walkthroughWebview.js"
import type { WebviewToExtMessage, InitPayload } from "../../webview/walkthroughWebview.js"
import type { Walkthrough } from "../../walkthrough/types.js"
import type { DriftReport, NodeDriftResult } from "../../walkthrough/drift.js"
import type { ReanalysisSignal } from "../../walkthrough/reanalysis.js"

// Augment the mock to support webview panels
const mockVscode = vscode as unknown as {
  _resetMockState: () => void
  _getLastCreatedWebviewPanel: () => unknown
  _getLastPostedWebviewMessage: () => unknown
}

// ---- Fixtures -------------------------------------------------------------

function makeWalkthrough(stepCount = 3): Walkthrough {
  const steps = Array.from({ length: stepCount }, (_, i) => ({
    id: `s${i + 1}`,
    title: `Step ${i + 1}`,
    nodeIds: [`n${i + 1}`],
    narrationMd: `Narration for step ${i + 1}. Uses \`code\` and **bold**.`,
  }))

  const nodes = Array.from({ length: stepCount }, (_, i) => ({
    id: `n${i + 1}`,
    kind: "function" as const,
    label: `Function ${i + 1}`,
    file: `src/file${i + 1}.ts`,
    tags: i === 0 ? ["frontend"] : i === 1 ? ["api"] : ["service"],
  }))

  const edges =
    stepCount > 1
      ? Array.from({ length: stepCount - 1 }, (_, i) => ({
          from: `n${i + 1}`,
          to: `n${i + 2}`,
          type: "calls" as const,
        }))
      : []

  return {
    version: "1",
    createdAt: "2025-01-01T00:00:00Z",
    createdBy: { tool: "opencode" },
    prompt: "Test walkthrough",
    nodes,
    edges,
    steps,
  }
}

// ---- Tests ----------------------------------------------------------------

describe("WalkthroughWebview", () => {
  beforeEach(() => {
    mockVscode._resetMockState()
  })

  it("starts at step 0", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)

    expect(viewer.currentStepIndex).toBe(0)
    expect(viewer.isOpen).toBe(false)
  })

  it("opens a panel and sets isOpen to true", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    expect(viewer.isOpen).toBe(true)
    expect(viewer.currentStepIndex).toBe(0)
  })

  it("panel HTML contains mermaid local script reference from dist/", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    const panel = viewer.panel as unknown as { webview: { html: string } }
    expect(panel.webview.html).toContain("mermaid")
    // Mermaid is vendored into dist/ by the build step (esbuild.js copyVendoredAssets)
    expect(panel.webview.html).toContain("dist/mermaid.min.js")
    // Must NOT reference node_modules (excluded by .vscodeignore)
    expect(panel.webview.html).not.toContain("node_modules")
    // Must not contain any remote CDN reference
    expect(panel.webview.html).not.toContain("cdn.jsdelivr.net")
    expect(panel.webview.html).not.toContain("unpkg.com")
  })

  it("panel HTML contains nonce-based CSP", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    const panel = viewer.panel as unknown as { webview: { html: string } }
    expect(panel.webview.html).toContain("Content-Security-Policy")
    expect(panel.webview.html).toContain("nonce-")
    expect(panel.webview.html).toContain("script-src")
    expect(panel.webview.html).toContain("default-src 'none'")
  })

  it("panel HTML contains stepper buttons", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    const panel = viewer.panel as unknown as { webview: { html: string } }
    expect(panel.webview.html).toContain("btn-prev")
    expect(panel.webview.html).toContain("btn-next")
    expect(panel.webview.html).toContain("Previous")
    expect(panel.webview.html).toContain("Next")
  })

  it("panel HTML is Mermaid-only (no ASCII toggle)", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    const panel = viewer.panel as unknown as { webview: { html: string } }
    // Mermaid-only: no view toggle UI
    expect(panel.webview.html).not.toContain("btn-ascii")
    expect(panel.webview.html).not.toContain("ascii-container")
  })

  it("panel HTML posts 'ready' message on load", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    const panel = viewer.panel as unknown as { webview: { html: string } }
    // Inline JS posts { type: "ready" } at the end
    expect(panel.webview.html).toContain('{ type: "ready" }')
  })

  it("panel HTML contains nodeClick message type", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    const panel = viewer.panel as unknown as { webview: { html: string } }
    expect(panel.webview.html).toContain('"nodeClick"')
  })

  it("panel HTML contains edgeClick message type", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    const panel = viewer.panel as unknown as { webview: { html: string } }
    expect(panel.webview.html).toContain('"edgeClick"')
  })

  it("exposes walkthrough after open", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    expect(viewer.walkthrough).toBe(wt)
    expect(viewer.walkthrough!.nodes.length).toBe(3)
    expect(viewer.walkthrough!.edges.length).toBe(2)
  })

  it("disposes cleanly", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")
    viewer.dispose()

    expect(viewer.isOpen).toBe(false)
  })

  // ---- Message routing ----

  it("fires onDidReceiveMessage for ready", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    const received: WebviewToExtMessage[] = []
    viewer.onDidReceiveMessage((msg) => received.push(msg))

    // Simulate the webview posting a "ready" message
    const panel = viewer.panel as unknown as {
      webview: { _messageEmitter: { fire: (data: unknown) => void } }
    }
    panel.webview._messageEmitter.fire({ type: "ready" })

    expect(received.length).toBe(1)
    expect(received[0].type).toBe("ready")
  })

  it("fires onDidReceiveMessage for nodeClick", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    const received: WebviewToExtMessage[] = []
    viewer.onDidReceiveMessage((msg) => received.push(msg))

    const panel = viewer.panel as unknown as {
      webview: { _messageEmitter: { fire: (data: unknown) => void } }
    }
    panel.webview._messageEmitter.fire({ type: "nodeClick", nodeId: "n1" })

    expect(received.length).toBe(1)
    expect(received[0].type).toBe("nodeClick")
    if (received[0].type === "nodeClick") {
      expect(received[0].nodeId).toBe("n1")
    }
  })

  it("fires onDidReceiveMessage for edgeClick", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "test-walkthrough")

    const received: WebviewToExtMessage[] = []
    viewer.onDidReceiveMessage((msg) => received.push(msg))

    const panel = viewer.panel as unknown as {
      webview: { _messageEmitter: { fire: (data: unknown) => void } }
    }
    panel.webview._messageEmitter.fire({
      type: "edgeClick",
      from: "n1",
      to: "n2",
      edgeIndex: 0,
    })

    expect(received.length).toBe(1)
    expect(received[0].type).toBe("edgeClick")
    if (received[0].type === "edgeClick") {
      expect(received[0].from).toBe("n1")
      expect(received[0].to).toBe("n2")
      expect(received[0].edgeIndex).toBe(0)
    }
  })

  it("advances step on stepChange next and fires message", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough(3)

    viewer.open(wt, "test-walkthrough")
    expect(viewer.currentStepIndex).toBe(0)

    const received: WebviewToExtMessage[] = []
    viewer.onDidReceiveMessage((msg) => received.push(msg))

    const panel = viewer.panel as unknown as {
      webview: { _messageEmitter: { fire: (data: unknown) => void } }
    }

    // Step forward
    panel.webview._messageEmitter.fire({ type: "stepChange", direction: "next" })
    expect(viewer.currentStepIndex).toBe(1)
    expect(received.length).toBe(1)
    expect(received[0].type).toBe("stepChange")

    // Step forward again
    panel.webview._messageEmitter.fire({ type: "stepChange", direction: "next" })
    expect(viewer.currentStepIndex).toBe(2)

    // At the end, step forward should not advance beyond last step
    panel.webview._messageEmitter.fire({ type: "stepChange", direction: "next" })
    expect(viewer.currentStepIndex).toBe(2)
  })

  it("goes back on stepChange prev", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough(3)

    viewer.open(wt, "test-walkthrough")

    const panel = viewer.panel as unknown as {
      webview: { _messageEmitter: { fire: (data: unknown) => void } }
    }

    // Step forward twice
    panel.webview._messageEmitter.fire({ type: "stepChange", direction: "next" })
    panel.webview._messageEmitter.fire({ type: "stepChange", direction: "next" })
    expect(viewer.currentStepIndex).toBe(2)

    // Step back
    panel.webview._messageEmitter.fire({ type: "stepChange", direction: "prev" })
    expect(viewer.currentStepIndex).toBe(1)

    // Step back again
    panel.webview._messageEmitter.fire({ type: "stepChange", direction: "prev" })
    expect(viewer.currentStepIndex).toBe(0)

    // At the start, step back should not go below 0
    panel.webview._messageEmitter.fire({ type: "stepChange", direction: "prev" })
    expect(viewer.currentStepIndex).toBe(0)
  })

  it("re-uses existing panel on second open call", () => {
    const extensionUri = vscode.Uri.parse("/test/extension")
    const viewer = new WalkthroughWebview(extensionUri)
    const wt = makeWalkthrough()

    viewer.open(wt, "first")
    const panel1 = viewer.panel

    viewer.open(wt, "second")
    const panel2 = viewer.panel

    expect(panel1).toBe(panel2)
    expect(viewer.currentStepIndex).toBe(0)
  })

  // ---- Drift display ----

  describe("drift display in webview", () => {
    function makeDriftReport(statuses: Record<string, { status: string; detail: string }>): DriftReport {
      const report: DriftReport = new Map()
      for (const [nodeId, info] of Object.entries(statuses)) {
        report.set(nodeId, {
          status: info.status as NodeDriftResult["status"],
          detail: info.detail,
        })
      }
      return report
    }

    function makeReanalysisSignal(
      needed: boolean,
      triggers: string[] = [],
    ): ReanalysisSignal {
      return {
        reanalysisNeeded: needed,
        triggers: triggers as ReanalysisSignal["triggers"],
        metrics: {
          totalNodes: 3,
          driftedNodes: needed ? 2 : 0,
          driftRatio: needed ? 0.67 : 0,
          totalEdges: 2,
          nonHeuristicEdges: 2,
          brokenEdges: needed ? 1 : 0,
          brokenEdgeRatio: needed ? 0.5 : 0,
          criticalMissingNodes: [],
          criticalBrokenEdges: [],
        },
      }
    }

    it("init payload includes empty drift when no drift data provided", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      viewer.open(wt, "test-walkthrough")

      // Simulate ready → triggers _sendInit()
      const panel = viewer.panel as unknown as {
        webview: { _messageEmitter: { fire: (data: unknown) => void } }
      }
      panel.webview._messageEmitter.fire({ type: "ready" })

      const msg = mockVscode._getLastPostedWebviewMessage() as {
        type: string
        payload: InitPayload
      }
      expect(msg).toBeDefined()
      expect(msg.type).toBe("init")
      expect(msg.payload.nodeDrift).toEqual([])
      expect(msg.payload.reanalysis).toBeNull()
    })

    it("init payload includes drift statuses when drift report provided", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      const drift = makeDriftReport({
        n1: { status: "unchanged", detail: "No change" },
        n2: { status: "changed", detail: "Text hash differs" },
        n3: { status: "missing", detail: "File deleted" },
      })

      viewer.open(wt, "test-walkthrough", drift)

      const panel = viewer.panel as unknown as {
        webview: { _messageEmitter: { fire: (data: unknown) => void } }
      }
      panel.webview._messageEmitter.fire({ type: "ready" })

      const msg = mockVscode._getLastPostedWebviewMessage() as {
        type: string
        payload: InitPayload
      }
      expect(msg.payload.nodeDrift).toHaveLength(3)
      expect(msg.payload.nodeDrift).toEqual(
        expect.arrayContaining([
          { nodeId: "n1", status: "unchanged", detail: "No change" },
          { nodeId: "n2", status: "changed", detail: "Text hash differs" },
          { nodeId: "n3", status: "missing", detail: "File deleted" },
        ]),
      )
    })

    it("init payload includes reanalysis signal when provided", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      const drift = makeDriftReport({
        n1: { status: "changed", detail: "changed" },
        n2: { status: "missing", detail: "missing" },
        n3: { status: "unchanged", detail: "ok" },
      })
      const reanalysis = makeReanalysisSignal(true, ["node_drift_ratio", "broken_edges"])

      viewer.open(wt, "test-walkthrough", drift, reanalysis)

      const panel = viewer.panel as unknown as {
        webview: { _messageEmitter: { fire: (data: unknown) => void } }
      }
      panel.webview._messageEmitter.fire({ type: "ready" })

      const msg = mockVscode._getLastPostedWebviewMessage() as {
        type: string
        payload: InitPayload
      }
      expect(msg.payload.reanalysis).toEqual({
        reanalysisNeeded: true,
        triggers: ["node_drift_ratio", "broken_edges"],
      })
    })

    it("init payload reanalysis is null when reanalysis not needed", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      const drift = makeDriftReport({
        n1: { status: "unchanged", detail: "ok" },
      })
      const reanalysis = makeReanalysisSignal(false)

      viewer.open(wt, "test-walkthrough", drift, reanalysis)

      const panel = viewer.panel as unknown as {
        webview: { _messageEmitter: { fire: (data: unknown) => void } }
      }
      panel.webview._messageEmitter.fire({ type: "ready" })

      const msg = mockVscode._getLastPostedWebviewMessage() as {
        type: string
        payload: InitPayload
      }
      // Even though reanalysis was provided, it should be serialised
      expect(msg.payload.reanalysis).toEqual({
        reanalysisNeeded: false,
        triggers: [],
      })
    })

    it("HTML contains drift-badge CSS class", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      viewer.open(wt, "test-walkthrough")

      const panel = viewer.panel as unknown as { webview: { html: string } }
      expect(panel.webview.html).toContain("drift-badge")
    })

    it("HTML contains reanalysis banner element", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      viewer.open(wt, "test-walkthrough")

      const panel = viewer.panel as unknown as { webview: { html: string } }
      expect(panel.webview.html).toContain("reanalysis-banner")
      expect(panel.webview.html).toContain("re-analysis recommended")
    })

    it("HTML contains drift badge rendering logic", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      viewer.open(wt, "test-walkthrough")

      const panel = viewer.panel as unknown as { webview: { html: string } }
      // Verify the JS contains drift badge creation logic
      expect(panel.webview.html).toContain("data-status")
      expect(panel.webview.html).toContain("state.nodeDrift")
    })

    it("HTML contains reanalysis trigger labels", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      viewer.open(wt, "test-walkthrough")

      const panel = viewer.panel as unknown as { webview: { html: string } }
      expect(panel.webview.html).toContain("node_drift_ratio")
      expect(panel.webview.html).toContain("broken_edges")
      expect(panel.webview.html).toContain("critical_break")
    })

    it("drift data is preserved when panel is re-used", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      const drift = makeDriftReport({
        n1: { status: "changed", detail: "changed" },
      })
      const reanalysis = makeReanalysisSignal(true, ["node_drift_ratio"])

      // First open
      viewer.open(wt, "first", drift, reanalysis)
      const panel1 = viewer.panel

      // Second open with new drift data (re-uses panel)
      const drift2 = makeDriftReport({
        n1: { status: "moved", detail: "moved" },
      })
      viewer.open(wt, "second", drift2)
      const panel2 = viewer.panel

      expect(panel1).toBe(panel2)

      // Trigger init to get the payload
      const panel = viewer.panel as unknown as {
        webview: { _messageEmitter: { fire: (data: unknown) => void } }
      }
      panel.webview._messageEmitter.fire({ type: "ready" })

      const msg = mockVscode._getLastPostedWebviewMessage() as {
        type: string
        payload: InitPayload
      }
      // Should use the updated drift2 data
      expect(msg.payload.nodeDrift).toEqual(
        expect.arrayContaining([
          { nodeId: "n1", status: "moved", detail: "moved" },
        ]),
      )
      // Reanalysis was not provided on second open, so it should be null
      expect(msg.payload.reanalysis).toBeNull()
    })
  })

  // ---- Split-view (default behavior) ----

  describe("split-view defaults", () => {
    it("HTML does not contain dig-in toggle (removed)", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      viewer.open(wt, "test-walkthrough")

      const panel = viewer.panel as unknown as { webview: { html: string } }
      expect(panel.webview.html).not.toContain("dig-in-toggle")
      expect(panel.webview.html).not.toContain("Dig in")
      expect(panel.webview.html).not.toContain("digInToggle")
    })
  })

  // ---- Mermaid node highlight ----

  describe("mermaid node highlight", () => {
    it("HTML contains crumbpath-active CSS styles", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      viewer.open(wt, "test-walkthrough")

      const panel = viewer.panel as unknown as { webview: { html: string } }
      expect(panel.webview.html).toContain("crumbpath-active")
    })

    it("HTML contains highlightActiveNode function", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      viewer.open(wt, "test-walkthrough")

      const panel = viewer.panel as unknown as { webview: { html: string } }
      expect(panel.webview.html).toContain("highlightActiveNode")
    })

    it("HTML handles highlightNode message from extension", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      viewer.open(wt, "test-walkthrough")

      const panel = viewer.panel as unknown as { webview: { html: string } }
      expect(panel.webview.html).toContain('"highlightNode"')
    })

    it("highlightNode sends a postMessage to the webview", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      viewer.open(wt, "test-walkthrough")

      // Call highlightNode
      viewer.highlightNode("n1")

      const msg = mockVscode._getLastPostedWebviewMessage() as {
        type: string
        nodeId: string
      }
      expect(msg).toBeDefined()
      expect(msg.type).toBe("highlightNode")
      expect(msg.nodeId).toBe("n1")
    })

    it("node click in graph calls highlightActiveNode", () => {
      const extensionUri = vscode.Uri.parse("/test/extension")
      const viewer = new WalkthroughWebview(extensionUri)
      const wt = makeWalkthrough()

      viewer.open(wt, "test-walkthrough")

      const panel = viewer.panel as unknown as { webview: { html: string } }
      // The inline JS should call highlightActiveNode when a node is clicked
      expect(panel.webview.html).toContain("highlightActiveNode(nodeId)")
    })
  })
})
