# Task 04 Review: Walkthrough Viewer Webview (Mermaid + Stepper)

**Reviewer:** coder-agent (claude-opus-4.6)
**Date:** 2026-02-12
**Scope:** Implementation Plan section 4 — all checklist items and verification items.

---

## Summary

Section 4 is **substantially implemented** with real (non-stubbed) rendering,
message handling, and stepper logic. The Mermaid graph generation and ASCII
fallback are fully functional, not stubs. The webview panel lifecycle, CSP, and
round-trip messaging are production-quality. ~~One **significant packaging gap**
exists: Mermaid JS is loaded from `node_modules/` at runtime, which works in
dev but will break in a published VSIX because `.vscodeignore` excludes
`node_modules/**`.~~ **Fixed:** Mermaid JS is now vendored into `dist/` during
the build step and loaded from there.

---

## Checklist Item Review

### 4.1 — Implement `WalkthroughWebview` panel

**Status:** PASS

**Evidence:**
- `src/webview/walkthroughWebview.ts` (902 lines): Full `WalkthroughWebview` class implementing `vscode.Disposable`.
- Creates a `WebviewPanel` with `viewType: "crumbpath.walkthrough"`, opens in `ViewColumn.Beside`.
- Panel lifecycle managed: `open()` creates or re-uses panel; `dispose()` cleans up.
- Singleton registered in `extension.ts:160` — `webviewViewer = new WalkthroughWebview(context.extensionUri)`.
- Exposed via `getWebviewViewer()` for test access (`extension.ts:71`).
- `retainContextWhenHidden: true` for state preservation.

### 4.2 — Render Mermaid flowchart from graph nodes/edges (local assets; no remote CDN)

**Status:** PASS

**Evidence:**
- `src/webview/mermaidGraph.ts`: `generateMermaidFlowchart()` — real, pure-function implementation. Generates `flowchart LR` syntax with subgraph clustering by `tags[0]`, correct node shapes (cylinder for query/table), edge labels, and label sanitisation. **Not a stub.**
- Mermaid JS loaded from local vendored file: `walkthroughWebview.ts` builds URI via `webview.asWebviewUri(Uri.joinPath(this._extensionUri, "dist", "mermaid.min.js"))`. The file is copied from `node_modules/` into `dist/` by `esbuild.js` `copyVendoredAssets()` during build.
- `localResourceRoots` correctly includes `dist/` path.
- `.vscodeignore` includes `!dist/**`, ensuring the vendored file ships in the VSIX.

### 4.3 — Implement stepper UI (Next/Prev) showing `steps[].title` and `steps[].narrationMd`

**Status:** PASS

**Evidence:**
- HTML template contains complete stepper markup: `stepper-title`, `stepper-badge` (step N/M), `stepper-narration`, `stepper-nodes`, `btn-prev`, `btn-next` (`walkthroughWebview.ts:646-657`).
- `displayStep()` JS function updates title, badge text, narration HTML, and clickable node IDs (`walkthroughWebview.ts:779-804`).
- Narration rendered via `renderMarkdown()` (markdown-it, HTML disabled for XSS safety) — `walkthroughWebview.ts:343`.
- Prev/Next buttons post `{ type: "stepChange", direction: "prev"|"next" }` to extension host (`walkthroughWebview.ts:815-821`).
- `_handleStepChange()` in extension host clamps index within bounds, updates `_currentStepIndex`, and sends `updateStep` message back (`walkthroughWebview.ts:242-256`).
- Button enable/disable logic in `updateNavButtons()`: Prev disabled at index 0, Next disabled at last step (`walkthroughWebview.ts:807-812`).

### 4.4 — Implement webview -> extension round-trip selection messages

**Status:** PASS

**Evidence:**

**nodeClick -> focus node + navigate:**
- Webview JS attaches click handlers to Mermaid SVG `g.node` elements, strips Mermaid ID prefix, posts `{ type: "nodeClick", nodeId }` (`walkthroughWebview.ts:849-861`).
- Clickable node IDs in stepper also post `nodeClick` (`walkthroughWebview.ts:789-791`).
- Extension host handler in `extension.ts:412-422`: looks up node by ID, calls `guidanceController.setFocusNode()`, then `navigateToNode()`.

**edgeClick -> navigate to best callsite target:**
- Webview JS attaches click handlers to `g.edgePath` elements, matches by index to `state.edges[]`, posts `{ type: "edgeClick", from, to, edgeIndex }` (`walkthroughWebview.ts:865-880`).
- Extension host handler in `extension.ts:425-448`: uses `selectEdgeCallsiteTarget()` from `navigator/targets.ts` to find best callsite, then `navigateToResolvedTarget()`. Falls back to navigating to `to` node if edge not found.

**stepChange -> navigate to step focus target:**
- Extension host handler in `extension.ts:450-487`: after step index update, calls `computeStepFocusTargets()` using deterministic ordering from `navigator/targets.ts`, navigates to first target. Falls back to `step.focus?.primaryNodeId ?? step.nodeIds[0]`.

**Message type definitions:**
- `WebviewToExtMessage` union type: `ready | nodeClick | edgeClick | stepChange | toggleAscii` (`walkthroughWebview.ts:29-34`).
- `ExtToWebviewMessage` union type: `init | updateStep` (`walkthroughWebview.ts:37-39`).
- `onDidReceiveMessage` event emitter exposed for external listeners (`walkthroughWebview.ts:107-109`).

### 4.5 — Implement ASCII fallback view toggle

**Status:** PASS

**Evidence:**
- `generateAsciiGraph()` in `mermaidGraph.ts:136-196`: real implementation producing layered ASCII text with `[Tag]` labels, node labels, and `|`/`v` arrows between layers. **Not a stub.**
- ASCII text included in `InitPayload.asciiGraph` (`walkthroughWebview.ts:300-303`).
- Toggle buttons in HTML: `btn-mermaid` (active by default) and `btn-ascii` (`walkthroughWebview.ts:637-639`).
- Toggle JS: clicking ASCII button hides `#mermaid-container`, shows `#ascii-container`, swaps `.active` class, posts `{ type: "toggleAscii" }` (`walkthroughWebview.ts:824-839`).
- Extension host handles `toggleAscii` as a log-only message — toggle is entirely client-side (`walkthroughWebview.ts:228-229`).
- Spec reference: `walkthrough-format.md#L153` — "Keep it stable and layered" — matches the implementation's layered output.

---

## Verification Item Review

### V4.1 — Extension Host integration test: open viewer renders and stepper Next/Prev updates state

**Status:** PASS (partial depth)

**Evidence:**
- `src/test/integration/webview.test.ts` — 5 test cases in `WalkthroughWebview Integration` suite.
- **"viewer opens with fixture walkthrough from store"** (line 63): Loads `minimal.json` from store, opens viewer, asserts `isOpen`, `currentStepIndex === 0`, HTML contains local mermaid reference (no CDN), stepper buttons, CSP with nonce, ASCII toggle, and round-trip message types in JS source.
- **"viewer walkthrough is exposed for message handling"** (line 132): Verifies walkthrough data accessible after open (2 nodes, 1 edge, 2 steps matching minimal fixture).
- **Limitation:** Integration tests do not actually simulate Next/Prev step changes (cannot fire webview `postMessage` from integration test). Stepper state changes are tested in **unit tests** (`walkthroughWebview.test.ts:277-334`), which use the mock's `_messageEmitter.fire()` to simulate messages and assert `currentStepIndex` changes. This is a reasonable compromise given VS Code extension host test constraints.

### V4.2 — Extension Host integration test: clicking a node/edge in the webview posts a message and triggers navigation

**Status:** PASS (partial depth)

**Evidence:**
- `src/test/integration/webview.test.ts`:
  - **"simulated nodeClick message does not throw"** (line 172): Opens viewer, subscribes to `onDidReceiveMessage`, verifies the listener API is functional. Acknowledges inability to simulate webview `postMessage` in integration tests.
  - **"simulated edgeClick message does not throw"** (line 222): Same pattern — verifies the event API exists.
- **Unit tests** fill the gap more thoroughly:
  - `walkthroughWebview.test.ts:206-275`: Tests for `ready`, `nodeClick`, `edgeClick` messages via mock emitter — verifies the `onDidReceiveMessage` event fires with correct payloads including `nodeId`, `from`, `to`, `edgeIndex`.
- **Extension host wiring** confirmed in `extension.ts:187-189`: `webviewViewer.onDidReceiveMessage` connected to `handleWebviewMessage()` which dispatches to navigation functions.

---

## Gaps

### GAP-1: Mermaid JS packaging for VSIX distribution — **FIXED**

**Description:** ~~The webview loads Mermaid from `node_modules/mermaid/dist/mermaid.min.js` via `asWebviewUri`. The `.vscodeignore` (line 4) excludes `node_modules/**`. When the extension is packaged as a VSIX, `mermaid.min.js` will not be included, causing the webview to fail silently (CSP will block, Mermaid won't load, graph won't render).~~

**Fix applied (2026-02-12):**
1. `esbuild.js`: Added `copyVendoredAssets()` — copies `node_modules/mermaid/dist/mermaid.min.js` → `dist/mermaid.min.js` after each build. Runs in both development and production builds, and before watch mode.
2. `src/webview/walkthroughWebview.ts`: Changed `asWebviewUri` path from `node_modules/mermaid/dist/mermaid.min.js` to `dist/mermaid.min.js`. Removed `node_modules` from `localResourceRoots` (only `dist/` needed). Updated header comment.
3. `src/test/unit/walkthroughWebview.test.ts`: Updated test to assert `dist/mermaid.min.js` path and explicitly reject any `node_modules` reference in webview HTML.
4. `.vscodeignore`: Already includes `!dist/**` (line 20), so `dist/mermaid.min.js` is included in the VSIX.

**Evidence:** `bun run test:layer0` and `bun run test:layer1` pass.

### GAP-2: Integration test depth for stepper round-trip (LOW)

**Description:** Integration tests verify the viewer opens and API surface is correct, but cannot simulate actual webview `postMessage` in the Extension Host. Step navigation round-trips (Next/Prev changing `currentStepIndex` and triggering navigation) are only tested at the unit level with mocks.

**Impact:** Low — this is a known limitation of VS Code extension testing. The unit tests adequately cover the logic. A Layer 3 (Playwright Electron) test would be the proper way to close this gap, and the plan already marks it as optional.

### GAP-3: `crumbpath.generate` command is stubbed (NOTE — not part of section 4, but related)

**Description:** `extension.ts:243` logs `"generation pipeline not yet wired"` and shows a warning message. This is declared as expected in section 10: "generate/open/validate drift; regeneration/publish/export can be stubbed."

**Impact:** None for section 4 review. The webview rendering pipeline (Mermaid generation, HTML, stepper) is fully functional and independent of the generation pipeline. Walkthroughs are loaded from `.crumbpath/*.json` files.

---

## Notes

1. **Mermaid graph generation is real, not stubbed.** `generateMermaidFlowchart()` produces valid Mermaid `flowchart LR` syntax with subgraph clustering, edge labels, node shape differentiation (cylinder for query/table), and label sanitisation. 25 unit tests cover it (`mermaidGraph.test.ts`).

2. **ASCII graph generation is real, not stubbed.** `generateAsciiGraph()` produces layered ASCII output matching the spec's format (`[Frontend]  LoginForm.onSubmit` with `|`/`v` arrows). Deterministic/stable output is tested.

3. **renderMarkdown is real.** Uses `markdown-it` with `html: false` for XSS safety. Unit tests verify code blocks, bold, italic, links, lists, and that raw HTML is escaped. 9 unit tests cover it.

4. **Security posture is good.** CSP with nonce-based script/style-src, `default-src 'none'`, no CDN, `securityLevel: "strict"` in Mermaid config. HTML injection prevented by markdown-it's `html: false` mode.

5. **Drift and fallback integration into webview is complete.** The `InitPayload` carries `nodeDrift[]`, `reanalysis`, and `fallback` data. The webview renders drift badges on nodes, a reanalysis warning banner, and a persistent heuristic fallback banner. All tested in unit tests (`walkthroughWebview.test.ts:353-589`).

6. **Message type coverage is thorough.** Five webview-to-extension message types (`ready`, `nodeClick`, `edgeClick`, `stepChange`, `toggleAscii`) and two extension-to-webview types (`init`, `updateStep`) are defined, handled, and tested.

7. **Panel re-use works correctly.** Second `open()` call re-uses existing panel (tested in `walkthroughWebview.test.ts:336-349`), resets step index to 0, and sends new `init` payload.
