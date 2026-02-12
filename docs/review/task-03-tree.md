# Task 03 Review: Tree View (Activity Bar)

Reviewed: 2026-02-12
Specs checked:
- `docs/walkthrough-extension/extension-architecture.md#L54-L57`
- `docs/walkthrough-extension/overview.md#L30-L33`
- `docs/walkthrough-extension/verification-plan.md#L63`
- `implementation_plan.md` section 3

---

## 1. Activity Bar Container `OpenCode` + TreeView `Walkthroughs`

**Status: PASS**

### Evidence

| Spec requirement | Location | Present | Detail |
|---|---|---|---|
| Activity Bar container with id `crumbpath` | `package.json:28-33` | Yes | `"id": "crumbpath"`, `"title": "OpenCode"`, `"icon": "$(book)"` |
| Container title is `"OpenCode"` | `package.json:30` | Yes | Matches spec `extension-architecture.md#L56` |
| TreeView with id `crumbpath.walkthroughs` | `package.json:38-41` | Yes | `"id": "crumbpath.walkthroughs"`, `"name": "Walkthroughs"` |
| View registered under `crumbpath` container | `package.json:37` | Yes | Key in `"views"` object is `"crumbpath"` |
| Activation on view open | `package.json:23` | Yes | `"onView:crumbpath.walkthroughs"` in `activationEvents` |
| Refresh button in view title bar | `package.json:125-132` | Yes | `crumbpath.refreshWalkthroughs` in `view/title` menu, `when == crumbpath.walkthroughs`, group `navigation` |
| TreeView created via `window.createTreeView` | `extension.ts:107-110` | Yes | `vscode.window.createTreeView("crumbpath.walkthroughs", { treeDataProvider: treeProvider, showCollapseAll: true })` |
| TreeView disposal registered | `extension.ts:111` | Yes | `context.subscriptions.push(treeView)` |
| TreeProvider disposal registered | `extension.ts:105` | Yes | `context.subscriptions.push(treeProvider)` |
| Initial data load triggered | `extension.ts:114` | Yes | `void treeProvider.refresh()` |

### Gaps

None.

---

## 2. Tree Structure: Walkthrough -> Steps -> Nodes

**Status: PASS**

### Evidence

| Spec requirement | Location | Present | Detail |
|---|---|---|---|
| Three-level hierarchy documented | `treeView.ts:5-8` | Yes | Comment: `Walkthrough (root) -> Step -> Node` |
| `WalkthroughTreeItem` extends `vscode.TreeItem` | `treeView.ts:49` | Yes | Class extends `vscode.TreeItem` with `meta` discriminated union |
| Meta discriminated by `kind`: `walkthrough`, `step`, `node` | `treeView.ts:56-58` | Yes | Union type with three branches |
| Context values for `when` clauses | `treeView.ts:27-28` | Yes | `CONTEXT_WALKTHROUGH = "crumbpath.walkthrough"`, `CONTEXT_STEP = "crumbpath.step"`, `CONTEXT_NODE = "crumbpath.node"` |
| Root level returns walkthroughs | `treeView.ts:183-185, 204-217` | Yes | `getChildren(undefined)` calls `_getRootItems()` which loads from store |
| Walkthrough level returns steps | `treeView.ts:188-189, 221-229` | Yes | `getChildren(walkthrough)` returns `stored.walkthrough.steps` as items |
| Step level returns nodes | `treeView.ts:193-194, 234-254` | Yes | `getChildren(step)` maps `step.nodeIds` via node lookup |
| Node level returns empty (leaf) | `treeView.ts:197-198` | Yes | Returns `[]` |
| Node lookup uses Map for efficiency | `treeView.ts:238-239` | Yes | `new Map(stored.walkthrough.nodes.map(n => [n.id, n]))` |
| Missing nodeIds filtered out | `treeView.ts:244` | Yes | `.filter((n): n is WalkthroughNode => n !== undefined)` |
| Walkthrough roots expanded by default | `treeView.ts:212` | Yes | `TreeItemCollapsibleState.Expanded` |
| Steps collapsed by default | `treeView.ts:226` | Yes | `TreeItemCollapsibleState.Collapsed` |
| Nodes are leaf (None) | `treeView.ts:249` | Yes | `TreeItemCollapsibleState.None` |

#### Item metadata

| Item level | Icon | Description |
|---|---|---|
| Walkthrough | `$(book)` | `"(draft)"` if draft, else `undefined` |
| Step | `$(list-ordered)` | `"N node(s)"` count |
| Node | Kind-specific icon (8 mappings) | `node.file` path |

Node kind icon mapping (`treeView.ts:99-120`):

| Kind | ThemeIcon |
|---|---|
| `function` | `symbol-function` |
| `component` | `symbol-class` |
| `route` | `globe` |
| `handler` | `zap` |
| `query` | `database` |
| `table` | `table` |
| `job` | `clock` |
| `topic` | `comment-discussion` |
| (default) | `symbol-misc` |

### Gaps

None.

---

## 3. Node Click Navigation

**Status: PASS**

### Evidence

| Spec requirement | Location | Present | Detail |
|---|---|---|---|
| Node items carry `crumbpath.revealNode` command | `treeView.ts:77-87` | Yes | `this.command = { command: "crumbpath.revealNode", ... }` |
| Command payload includes `walkthroughName`, `nodeId`, `node` | `treeView.ts:80-86` | Yes | Typed as `RevealNodePayload` with `satisfies` |
| `RevealNodePayload` interface exported | `treeView.ts:35-39` | Yes | `{ walkthroughName: string; nodeId: string; node: WalkthroughNode }` |
| `crumbpath.revealNode` registered in extension | `extension.ts:127-157` | Yes | `vscode.commands.registerCommand("crumbpath.revealNode", ...)` |
| Handler calls `navigateToNode()` | `extension.ts:144` | Yes | `await navigateToNode(payload.node, folders[0].uri)` |
| Handler updates guidance controller | `extension.ts:142` | Yes | `guidanceController?.setFocusNode(payload.nodeId)` |
| Error handling: no workspace | `extension.ts:134-138` | Yes | Shows warning message |
| Error handling: file-not-found | `extension.ts:146-149` | Yes | Shows warning message |
| Error handling: no-file | `extension.ts:150-153` | Yes | Shows warning message |
| `crumbpath.revealNode` declared in package.json | `package.json:73-76` | Yes | Title: `"CrumbPath: Reveal Node"` |

### Gaps

None.

---

## 4. TreeDataProvider API Conformance

**Status: PASS**

### Evidence

| API requirement | Location | Present | Detail |
|---|---|---|---|
| Implements `TreeDataProvider<WalkthroughTreeItem>` | `treeView.ts:137-138` | Yes | Explicit `implements` clause |
| `getTreeItem(element)` returns element | `treeView.ts:175-177` | Yes | Pass-through (items are fully resolved in `getChildren`) |
| `getChildren(element?)` async | `treeView.ts:179-199` | Yes | Returns `Promise<WalkthroughTreeItem[]>` |
| `onDidChangeTreeData` event | `treeView.ts:141-144` | Yes | `EventEmitter<WalkthroughTreeItem \| undefined \| null \| void>` |
| `refresh()` reloads from store and fires event | `treeView.ts:162-166` | Yes | `this._walkthroughs = await this._store.loadAll()` then `fire()` |
| Lazy initial load in `_getRootItems` | `treeView.ts:205-207` | Yes | Loads only if cache empty |
| Auto-refresh on store changes | `treeView.ts:153-156` | Yes | `this._store.onDidChange(() => this.refresh())` |
| `dispose()` cleans up listeners | `treeView.ts:168-171` | Yes | Disposes store listener and event emitter |

### Gaps

None.

---

## 5. Unit Tests (`src/test/unit/treeView.test.ts`)

**Status: PASS**

### Evidence

383-line test file with 5 `describe` blocks covering all tree provider behavior:

| Test suite | Tests | Coverage |
|---|---|---|
| **Hierarchy** | 4 tests | Root items from `getChildren(undefined)`, step children, node children (including multi-node steps), leaf returns `[]` |
| **Node command** | 1 test | `crumbpath.revealNode` command present, payload has `walkthroughName`, `nodeId`, `node.label` |
| **getTreeItem** | 1 test | Returns same object (identity check) |
| **Refresh** | 2 tests | `onDidChangeTreeData` fires on `refresh()`, empty roots when no workspace |
| **Item metadata** | 4 tests | Book icon on root, node count in step description, file path in node description, `symbol-function` icon for function nodes |

| Verification checkpoint | Test | Status |
|---|---|---|
| Walkthrough roots returned | `returns walkthrough roots from getChildren(undefined)` | Covered |
| Context values correct | Asserts `CONTEXT_WALKTHROUGH`, `CONTEXT_STEP`, `CONTEXT_NODE` | Covered |
| Step children match fixture | `returns step children for a walkthrough root` | Covered |
| Node children match fixture nodeIds | `returns node children for a step` | Covered |
| Multi-node step correct count | Step s2 asserts 2 nodes (`greet`, `formatName`) | Covered |
| Leaf has no children | `node items have no children (leaf)` | Covered |
| Node command payload shape | `node items have a crumbpath.revealNode command` | Covered |
| Refresh event fires | `fires onDidChangeTreeData when refresh() is called` | Covered |
| Empty workspace handled | `returns empty roots when no walkthroughs exist` | Covered |

Mock infrastructure (`__mocks__/vscode.ts`) provides:
- `MockTreeItem` (line 393-411) with all required fields
- `MockThemeIcon` (line 416-420) with `id` property
- `TreeItemCollapsibleState` enum (line 423-427)
- `_setFsReadDirectoryHandler` / `_setFsReadFileHandler` for mock FS
- `window.createTreeView` stub (line 143-149)

### Gaps

None.

---

## 6. Integration Tests (`src/test/integration/treeView.test.ts`)

**Status: PASS**

### Evidence

242-line integration test file with 7 tests in the `WalkthroughTreeView Integration` suite:

| Test | Verifies | Status |
|---|---|---|
| `tree provider is available after activation` | Extension exposes `getTreeProvider()` in its public API | Covered |
| `root items contain the 'minimal' walkthrough from fixture` | Fixture `.crumbpath/minimal.json` appears as root with `crumbpath.walkthrough` context | Covered |
| `walkthrough root has step children matching fixture` | 2 steps: "The greet function" + "Name formatting", both `crumbpath.step` | Covered |
| `step children are the expected nodes` | Step s1: 1 node (`greet`), Step s2: 2 nodes (`greet`, `formatName`), context `crumbpath.node`, description `src/greeter.ts` | Covered |
| `node items carry crumbpath.revealNode command` | Command string, argument count, payload shape (walkthroughName, nodeId, node.label) | Covered |
| `node items are leaf (no children)` | `getChildren(node)` returns empty array | Covered |
| `crumbpath.revealNode command is registered` | In `vscode.commands.getCommands()` result | Covered |
| `crumbpath.refreshWalkthroughs command is registered` | In `vscode.commands.getCommands()` result | Covered |

Test infrastructure:
- Uses `@vscode/test-cli` + `@vscode/test-electron` (`.vscode-test.mjs`)
- Workspace folder: `src/test/fixtures/sample-workspace` (contains `.crumbpath/minimal.json`)
- Mocha timeout: 20s
- Accesses tree provider via extension activation API: `ext.activate()` returns `{ getTreeProvider }` (verified in `extension.ts:355-361`)
- Graceful skip when no workspace folder open

| Spec requirement (verification-plan.md#L63) | Coverage |
|---|---|
| TreeView contents match expected walkthrough steps/nodes | Fully covered: root, steps, nodes all verified against fixture data |

### Gaps

None.

---

## 7. Fixture Data Alignment

**Status: PASS**

### Evidence

The integration test workspace folder (`src/test/fixtures/sample-workspace/.crumbpath/minimal.json`) contains:
- 2 nodes: `n1` (greet, function) and `n2` (formatName, function)
- 1 edge: `n1 -> n2` (calls)
- 2 steps: `s1` ("The greet function", nodeIds: `["n1"]`) and `s2` ("Name formatting", nodeIds: `["n1", "n2"]`)

Both unit test fixtures and integration test fixtures use matching data. The unit test creates an in-memory equivalent via `fixtureWalkthrough()` helper (lines 31-89 of `treeView.test.ts`).

### Gaps

None.

---

## Summary

| Checklist item (implementation_plan.md section 3) | Status |
|---|---|
| Contribute Activity Bar container `OpenCode` | PASS |
| Contribute TreeView `Walkthroughs` | PASS |
| Tree structure: walkthrough -> steps -> nodes | PASS |
| Clicking nodes triggers navigation (`crumbpath.revealNode`) | PASS |
| Extension Host integration test: TreeView shows walkthrough, steps, nodes from fixture JSON | PASS |

**Overall Status: PASS -- No gaps found. All spec requirements from `extension-architecture.md#L54-L57`, `overview.md#L30-L33`, and `verification-plan.md#L63` are fully implemented and tested at both unit and integration levels.**

### Notes

- The `showCollapseAll: true` option on `createTreeView` (extension.ts:109) is a nice UX addition not explicitly required by the spec.
- The store auto-refresh listener (`treeView.ts:153-156`) ensures the tree stays in sync when `.crumbpath/` files are added/removed/changed via the `FileSystemWatcher` in `store.ts:92-98`. This reactive behavior exceeds the spec's minimum requirement.
- The `_getRootItems` lazy-load pattern (line 205-207) means the first `getChildren(undefined)` call triggers a store load if the cache is empty, while subsequent calls use the refresh-populated cache. This is correct behavior.
- Node items only set the `command` property (for click navigation). Step and walkthrough items do not define a click command, which is appropriate -- they serve as collapsible containers only.
- The `RevealNodePayload` passes the full `WalkthroughNode` object in the command arguments. This works because VS Code serializes command arguments, and the node object is a plain data structure (no class instances or circular references).
