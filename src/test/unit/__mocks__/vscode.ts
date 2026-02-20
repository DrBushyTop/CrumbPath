// Minimal mock of the vscode module for unit tests.
// Only stubs the APIs that our extension currently uses at import/activation time.

// ---- Mock types that mirror VS Code classes --------------------------------

class MockRange {
  readonly start: MockPosition
  readonly end: MockPosition
  readonly isEmpty: boolean

  constructor(
    startLine: number,
    startChar: number,
    endLine: number,
    endChar: number,
  ) {
    this.start = new MockPosition(startLine, startChar)
    this.end = new MockPosition(endLine, endChar)
    this.isEmpty = startLine === endLine && startChar === endChar
  }
}

class MockPosition {
  readonly line: number
  readonly character: number

  constructor(line: number, character: number) {
    this.line = line
    this.character = character
  }
}

// ---- Mock editor -----------------------------------------------------------

/** Tracks calls for assertions in tests. */
let _lastShownDocument: unknown = undefined
let _lastShowOptions: unknown = undefined
let _lastRevealedRange: unknown = undefined
let _lastCreatedWebviewPanel: unknown = undefined
let _lastPostedWebviewMessage: unknown = undefined

/** Retrieve the last showTextDocument call for assertions. */
export function _getLastShownDocument() {
  return _lastShownDocument
}
export function _getLastShowOptions() {
  return _lastShowOptions
}
export function _getLastRevealedRange() {
  return _lastRevealedRange
}
export function _getLastCreatedWebviewPanel() {
  return _lastCreatedWebviewPanel
}
export function _getLastPostedWebviewMessage() {
  return _lastPostedWebviewMessage
}
export function _resetMockState() {
  _lastShownDocument = undefined
  _lastShowOptions = undefined
  _lastRevealedRange = undefined
  _lastCreatedWebviewPanel = undefined
  _lastPostedWebviewMessage = undefined
  _commandResults = {}
  _openTextDocumentHandler = undefined
  _fsReadDirectoryHandler = undefined
  _fsReadFileHandler = undefined
  _fsStatHandler = undefined
  _fsWriteFileHandler = undefined
}

// ---- Mock filesystem handlers -----------------------------------------------

let _fsReadDirectoryHandler:
  | ((uri: unknown) => Promise<[string, number][]>)
  | undefined = undefined

let _fsReadFileHandler:
  | ((uri: unknown) => Promise<Uint8Array>)
  | undefined = undefined

let _fsStatHandler:
  | ((uri: unknown) => Promise<unknown>)
  | undefined = undefined

let _fsWriteFileHandler:
  | ((uri: unknown, content: Uint8Array) => Promise<void>)
  | undefined = undefined

/** Set a custom handler for workspace.fs.readDirectory. */
export function _setFsReadDirectoryHandler(handler: (uri: unknown) => Promise<[string, number][]>) {
  _fsReadDirectoryHandler = handler
}

/** Set a custom handler for workspace.fs.readFile. */
export function _setFsReadFileHandler(handler: (uri: unknown) => Promise<Uint8Array>) {
  _fsReadFileHandler = handler
}

/** Set a custom handler for workspace.fs.stat. */
export function _setFsStatHandler(handler: (uri: unknown) => Promise<unknown>) {
  _fsStatHandler = handler
}

/** Set a custom handler for workspace.fs.writeFile. */
export function _setFsWriteFileHandler(handler: (uri: unknown, content: Uint8Array) => Promise<void>) {
  _fsWriteFileHandler = handler
}

// ---- Mock command results --------------------------------------------------

let _commandResults: Record<string, unknown> = {}

/** Set a mock result for a specific command. */
export function _setCommandResult(command: string, result: unknown) {
  _commandResults[command] = result
}

// ---- Mock openTextDocument handler -----------------------------------------

let _openTextDocumentHandler:
  | ((uri: unknown) => unknown)
  | undefined = undefined

/** Set a custom handler for workspace.openTextDocument. */
export function _setOpenTextDocumentHandler(handler: (uri: unknown) => unknown) {
  _openTextDocumentHandler = handler
}

// ---- API stubs -------------------------------------------------------------

const commands = {
  registerCommand: () => ({ dispose: () => {} }),
  getCommands: async () => [],
  executeCommand: async (command: string, ..._args: unknown[]) => {
    if (command in _commandResults) {
      return _commandResults[command]
    }
    return undefined
  },
}

const mockEditor = {
  revealRange: (range: unknown, _type?: unknown) => {
    _lastRevealedRange = range
  },
}

const window = {
  createOutputChannel: () => ({
    appendLine: () => {},
    show: () => {},
    dispose: () => {},
  }),
  showInformationMessage: async () => undefined,
  showErrorMessage: async () => undefined,
  showWarningMessage: async () => undefined,
  showInputBox: async () => undefined,
  showQuickPick: async () => undefined,
  showTextDocument: async (doc: unknown, options?: unknown) => {
    _lastShownDocument = doc
    _lastShowOptions = options
    return mockEditor
  },
  withProgress: async (
    _options: unknown,
    task: (
      progress: { report: (value: unknown) => void },
      token: { isCancellationRequested: boolean; onCancellationRequested: () => { dispose: () => void } },
    ) => Promise<unknown>,
  ) => {
    const progress = { report: () => {} }
    const token = {
      isCancellationRequested: false,
      onCancellationRequested: () => ({ dispose: () => {} }),
    }
    return task(progress, token)
  },
  createTreeView: (_viewId: string, _options: unknown) => ({
    dispose: () => {},
    reveal: async () => {},
    onDidChangeSelection: () => ({ dispose: () => {} }),
    onDidChangeVisibility: () => ({ dispose: () => {} }),
    onDidExpandElement: () => ({ dispose: () => {} }),
    onDidCollapseElement: () => ({ dispose: () => {} }),
  }),
  createWebviewPanel: (
    _viewType: string,
    title: string,
    _column: number,
    _options?: unknown,
  ) => {
    const messageEmitter = new MockEventEmitter<unknown>()
    const disposeEmitter = new MockEventEmitter<void>()
    const panel = {
      viewType: _viewType,
      title,
      webview: {
        html: "",
        options: {},
        asWebviewUri: (uri: unknown) => uri,
        cspSource: "",
        onDidReceiveMessage: messageEmitter.event,
        postMessage: async (msg: unknown) => {
          // Store for test inspection
          _lastPostedWebviewMessage = msg
          return true
        },
        _messageEmitter: messageEmitter,
      },
      visible: true,
      active: true,
      viewColumn: 1, // ViewColumn.One (main editor column)
      reveal: () => {},
      dispose: () => { disposeEmitter.fire() },
      onDidDispose: disposeEmitter.event,
      onDidChangeViewState: () => ({ dispose: () => {} }),
    }
    _lastCreatedWebviewPanel = panel
    return panel
  },
  createTextEditorDecorationType: (_options?: unknown) => ({
    key: `deco-${Math.random().toString(36).slice(2)}`,
    dispose: () => {},
  }),
  activeTextEditor: undefined as unknown,
  visibleTextEditors: [] as unknown[],
  onDidChangeActiveTextEditor: () => ({ dispose: () => {} }),
  onDidChangeVisibleTextEditors: () => ({ dispose: () => {} }),
  onDidChangeTextEditorSelection: () => ({ dispose: () => {} }),
}

const workspace = {
  workspaceFolders: undefined as
    | Array<{ uri: { fsPath: string }; name: string; index: number }>
    | undefined,
  getConfiguration: (_section?: string) => ({
    get: <T>(_key: string, defaultValue?: T) => defaultValue,
    has: () => false,
    inspect: () => undefined,
    update: async () => {},
  }),
  fs: {
    stat: async (uri: unknown) => {
      if (_fsStatHandler) {
        return _fsStatHandler(uri)
      }
      return { type: 2 /* Directory */ }
    },
    readDirectory: async (uri: unknown) => {
      if (_fsReadDirectoryHandler) {
        return _fsReadDirectoryHandler(uri)
      }
      return []
    },
    readFile: async (uri: unknown) => {
      if (_fsReadFileHandler) {
        return _fsReadFileHandler(uri)
      }
      return new Uint8Array()
    },
    writeFile: async (uri: unknown, content: Uint8Array) => {
      if (_fsWriteFileHandler) {
        return _fsWriteFileHandler(uri, content)
      }
    },
    delete: async () => {},
  },
  openTextDocument: async (uri: unknown) => {
    if (_openTextDocumentHandler) {
      return _openTextDocumentHandler(uri)
    }
    // Default: return a minimal mock document
    return {
      uri,
      lineCount: 100,
      getText: () => "",
    }
  },
  createFileSystemWatcher: () => ({
    onDidCreate: () => ({ dispose: () => {} }),
    onDidChange: () => ({ dispose: () => {} }),
    onDidDelete: () => ({ dispose: () => {} }),
    dispose: () => {},
  }),
  onDidChangeConfiguration: () => ({ dispose: () => {} }),
  registerTextDocumentContentProvider: () => ({ dispose: () => {} }),
}

const Uri = {
  parse: (s: string) => ({
    fsPath: s,
    toString: () => s,
    scheme: "file",
    path: s,
  }),
  joinPath: (base: { fsPath?: string }, ...segments: string[]) => {
    const basePath = base.fsPath ?? ""
    const joined = [basePath, ...segments].join("/")
    return {
      fsPath: joined,
      toString: () => joined,
      scheme: "file",
      path: joined,
    }
  },
  file: (path: string) => ({
    fsPath: path,
    toString: () => `file://${path}`,
    scheme: "file",
    path,
  }),
}

const env = {
  openExternal: async () => true,
}

/** vscode.FileType enum stub */
const FileType = {
  Unknown: 0,
  File: 1,
  Directory: 2,
  SymbolicLink: 64,
}

/** vscode.SymbolKind enum stub (mirrors real VS Code values) */
const SymbolKind = {
  File: 0,
  Module: 1,
  Namespace: 2,
  Package: 3,
  Class: 4,
  Method: 5,
  Property: 6,
  Field: 7,
  Constructor: 8,
  Enum: 9,
  Interface: 10,
  Function: 11,
  Variable: 12,
  Constant: 13,
  String: 14,
  Number: 15,
  Boolean: 16,
  Array: 17,
  Object: 18,
  Key: 19,
  Null: 20,
  EnumMember: 21,
  Struct: 22,
  Event: 23,
  Operator: 24,
  TypeParameter: 25,
  // Reverse mapping (number → name) for SymbolKind[kind]
  0: "File",
  1: "Module",
  2: "Namespace",
  3: "Package",
  4: "Class",
  5: "Method",
  6: "Property",
  7: "Field",
  8: "Constructor",
  9: "Enum",
  10: "Interface",
  11: "Function",
  12: "Variable",
  13: "Constant",
  14: "String",
  15: "Number",
  16: "Boolean",
  17: "Array",
  18: "Object",
  19: "Key",
  20: "Null",
  21: "EnumMember",
  22: "Struct",
  23: "Event",
  24: "Operator",
  25: "TypeParameter",
}

/** vscode.TextEditorRevealType enum stub */
const TextEditorRevealType = {
  Default: 0,
  InCenter: 1,
  InCenterIfOutsideViewport: 2,
  AtTop: 3,
}

/** vscode.TextEditorSelectionChangeKind enum stub */
const TextEditorSelectionChangeKind = {
  Keyboard: 1,
  Mouse: 2,
  Command: 3,
}

const Range = MockRange
const Position = MockPosition

/** Mock RelativePattern for FileSystemWatcher. */
class MockRelativePattern {
  constructor(
    public base: unknown,
    public pattern: string,
  ) {}
}

const RelativePattern = MockRelativePattern

/** Mock EventEmitter that mirrors vscode.EventEmitter. */
class MockEventEmitter<T> {
  private _listeners: Array<(e: T) => void> = []

  readonly event = (listener: (e: T) => void) => {
    this._listeners.push(listener)
    return { dispose: () => { this._listeners = this._listeners.filter(l => l !== listener) } }
  }

  fire(data: T): void {
    for (const listener of this._listeners) {
      listener(data)
    }
  }

  dispose(): void {
    this._listeners = []
  }
}

const EventEmitter = MockEventEmitter

/** Mock Disposable. */
class MockDisposable {
  constructor(private _callOnDispose: () => void) {}
  dispose(): void {
    this._callOnDispose()
  }
  static from(...disposableLikes: { dispose: () => void }[]): MockDisposable {
    return new MockDisposable(() => {
      for (const d of disposableLikes) d.dispose()
    })
  }
}

const Disposable = MockDisposable

/** Mock TreeItem that mirrors vscode.TreeItem. */
class MockTreeItem {
  label?: string
  collapsibleState?: number
  iconPath?: unknown
  description?: string | boolean
  tooltip?: string
  command?: { command: string; title: string; arguments?: unknown[] }
  contextValue?: string

  constructor(
    labelOrUri: string | unknown,
    collapsibleState?: number,
  ) {
    if (typeof labelOrUri === "string") {
      this.label = labelOrUri
    }
    this.collapsibleState = collapsibleState
  }
}

const TreeItem = MockTreeItem

/** Mock ThemeIcon that mirrors vscode.ThemeIcon. */
class MockThemeIcon {
  constructor(public readonly id: string) {}
}

const ThemeIcon = MockThemeIcon

/** vscode.TreeItemCollapsibleState enum stub */
const TreeItemCollapsibleState = {
  None: 0,
  Collapsed: 1,
  Expanded: 2,
}

/** vscode.ViewColumn enum stub */
const ViewColumn = {
  Active: -1,
  Beside: -2,
  One: 1,
  Two: 2,
  Three: 3,
}

/** vscode.OverviewRulerLane enum stub */
const OverviewRulerLane = {
  Left: 1,
  Center: 2,
  Right: 4,
  Full: 7,
}

/** vscode.ProgressLocation enum stub */
const ProgressLocation = {
  SourceControl: 1,
  Window: 10,
  Notification: 15,
}

/** Mock ThemeColor */
class MockThemeColor {
  constructor(public readonly id: string) {}
}
const ThemeColor = MockThemeColor

// ---------------------------------------------------------------------------
// Comments API (minimal stubs)
// ---------------------------------------------------------------------------

const CommentThreadCollapsibleState = {
  Collapsed: 0,
  Expanded: 1,
}

const CommentMode = {
  Preview: 0,
  Editing: 1,
}

function createCommentController(_id: string, _label: string) {
  const controller = {
    options: undefined as unknown,
    createCommentThread(uri: any, range: any, _comments: any[]) {
      const thread = {
        uri,
        range,
        label: "",
        canReply: false,
        collapsibleState: CommentThreadCollapsibleState.Collapsed,
        comments: [] as any[],
        dispose() {},
      }
      return thread
    },
    dispose() {},
  }
  return controller
}

const comments = {
  createCommentController,
}

/** Mock MarkdownString */
class MockMarkdownString {
  value: string
  isTrusted: boolean = false
  supportHtml: boolean = false

  constructor(value: string = "", _supportThemeIcons?: boolean) {
    this.value = value
  }

  appendMarkdown(str: string): this {
    this.value += str
    return this
  }

  appendText(str: string): this {
    this.value += str
    return this
  }

  appendCodeblock(code: string, _language?: string): this {
    this.value += `\n\`\`\`\n${code}\n\`\`\`\n`
    return this
  }
}
const MarkdownString = MockMarkdownString

/** Mock CancellationToken */
const CancellationToken = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose: () => {} }),
}

/** Mock CodeLens */
class MockCodeLens {
  range: unknown
  command?: unknown
  isResolved: boolean

  constructor(range: unknown, command?: unknown) {
    this.range = range
    this.command = command
    this.isResolved = command !== undefined
  }
}
const CodeLens = MockCodeLens

/** Mock languages namespace */
const languages = {
  registerHoverProvider: (_selector: unknown, _provider: unknown) => ({
    dispose: () => {},
  }),
  registerCodeLensProvider: (_selector: unknown, _provider: unknown) => ({
    dispose: () => {},
  }),
}

export {
  commands,
  window,
  workspace,
  Uri,
  env,
  FileType,
  SymbolKind,
  TextEditorRevealType,
  TextEditorSelectionChangeKind,
  Range,
  Position,
  RelativePattern,
  EventEmitter,
  Disposable,
  TreeItem,
  ThemeIcon,
  ThemeColor,
  TreeItemCollapsibleState,
  ViewColumn,
  OverviewRulerLane,
  ProgressLocation,
  MarkdownString,
  CancellationToken,
  CodeLens,
  languages,
}
