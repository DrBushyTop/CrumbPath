// ---------------------------------------------------------------------------
// Unit tests for WalkthroughStore (task 2.1 + 2.2)
// Spec: docs/walkthrough-extension/verification-plan.md#L56
//       docs/walkthrough-extension/extension-architecture.md#L7
// ---------------------------------------------------------------------------

import { describe, it, expect, beforeEach } from "vitest"
import { WalkthroughStore } from "../../walkthrough/store.js"
import {
  workspace,
  _resetMockState,
  _setFsReadDirectoryHandler,
  _setFsReadFileHandler,
  _setFsStatHandler,
  _setFsWriteFileHandler,
  FileType,
} from "vscode"
import { WalkthroughValidationError } from "../../walkthrough/parseWalkthrough.js"

// ---------------------------------------------------------------------------
// Helpers – minimal valid walkthrough fixture
// ---------------------------------------------------------------------------

function minimalWalkthrough(): Record<string, unknown> {
  return {
    version: "1",
    createdAt: "2025-01-01T00:00:00Z",
    createdBy: { tool: "opencode" },
    prompt: "Explain the login flow",
    nodes: [{ id: "n1", kind: "function", label: "login" }],
    edges: [],
    steps: [
      {
        id: "s1",
        title: "Step 1",
        nodeIds: ["n1"],
        narrationMd: "This is **step 1**.",
      },
    ],
  }
}

/** Encode an object as UTF-8 Uint8Array (simulates file content). */
function toBytes(obj: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(obj))
}

// ---------------------------------------------------------------------------
// Mock workspaceState (in-memory key-value store)
// ---------------------------------------------------------------------------

function createMockWorkspaceState(): {
  get<T>(key: string, defaultValue?: T): T | undefined
  update(key: string, value: unknown): Promise<void>
  _data: Map<string, unknown>
} {
  const data = new Map<string, unknown>()
  return {
    _data: data,
    get<T>(key: string, defaultValue?: T): T | undefined {
      if (data.has(key)) return data.get(key) as T
      return defaultValue
    },
    async update(key: string, value: unknown): Promise<void> {
      if (value === undefined) {
        data.delete(key)
      } else {
        data.set(key, value)
      }
    },
  }
}

/** Create a minimal mock ExtensionContext with workspaceState. */
function createMockContext(workspaceState?: ReturnType<typeof createMockWorkspaceState>) {
  const ws = workspaceState ?? createMockWorkspaceState()
  return {
    subscriptions: [] as Array<{ dispose: () => void }>,
    workspaceState: ws,
    globalState: createMockWorkspaceState(),
    extensionPath: "/mock/extension",
    extensionUri: { fsPath: "/mock/extension" },
    storagePath: "/mock/storage",
    globalStoragePath: "/mock/globalStorage",
  } as unknown as import("vscode").ExtensionContext
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  _resetMockState()
})

// ---------------------------------------------------------------------------
// Suite: repo walkthrough discovery
// ---------------------------------------------------------------------------

describe("WalkthroughStore – repo discovery", () => {
  it("returns empty when no workspace folder is open", async () => {
    workspace.workspaceFolders = undefined
    const store = new WalkthroughStore()
    store.init(createMockContext())

    const results = await store.loadRepoWalkthroughs()
    expect(results).toEqual([])

    store.dispose()
  })

  it("returns empty when .crumbpath/ directory does not exist", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    _setFsReadDirectoryHandler(async () => {
      throw new Error("ENOENT: no such file or directory")
    })

    const store = new WalkthroughStore()
    store.init(createMockContext())

    const results = await store.loadRepoWalkthroughs()
    expect(results).toEqual([])

    store.dispose()
  })

  it("returns empty when .crumbpath/ exists but has no JSON files", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    _setFsReadDirectoryHandler(async () => [
      ["README.md", FileType.File],
    ] as [string, number][])

    const store = new WalkthroughStore()
    store.init(createMockContext())

    const results = await store.loadRepoWalkthroughs()
    expect(results).toEqual([])

    store.dispose()
  })

  it("discovers and parses valid .crumbpath/*.json files", async () => {
    const wt = minimalWalkthrough()

    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    _setFsReadDirectoryHandler(async () => [
      ["auth-flow.json", FileType.File],
      ["login.json", FileType.File],
    ] as [string, number][])

    _setFsReadFileHandler(async () => toBytes(wt))

    const store = new WalkthroughStore()
    store.init(createMockContext())

    const results = await store.loadRepoWalkthroughs()
    expect(results).toHaveLength(2)
    expect(results[0].name).toBe("auth-flow")
    expect(results[0].source).toBe("repo")
    expect(results[0].walkthrough.version).toBe("1")
    expect(results[0].uri).toBeDefined()
    expect(results[1].name).toBe("login")

    store.dispose()
  })

  it("skips invalid JSON files and returns valid ones", async () => {
    const validWt = minimalWalkthrough()
    const invalidJson = '{ broken json'

    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    _setFsReadDirectoryHandler(async () => [
      ["valid.json", FileType.File],
      ["broken.json", FileType.File],
    ] as [string, number][])

    _setFsReadFileHandler(async (uri: unknown) => {
      const path = (uri as { fsPath: string }).fsPath
      if (path.includes("broken")) {
        return new TextEncoder().encode(invalidJson)
      }
      return toBytes(validWt)
    })

    const store = new WalkthroughStore()
    store.init(createMockContext())

    const results = await store.loadRepoWalkthroughs()
    expect(results).toHaveLength(1)
    expect(results[0].name).toBe("valid")

    store.dispose()
  })

  it("skips files that fail schema validation", async () => {
    const invalidWt = { version: "1" } // missing required fields

    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    _setFsReadDirectoryHandler(async () => [
      ["bad-schema.json", FileType.File],
    ] as [string, number][])

    _setFsReadFileHandler(async () => toBytes(invalidWt))

    const store = new WalkthroughStore()
    store.init(createMockContext())

    const results = await store.loadRepoWalkthroughs()
    expect(results).toHaveLength(0)

    store.dispose()
  })

  it("ignores non-JSON files in .crumbpath/", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    _setFsReadDirectoryHandler(async () => [
      ["readme.md", FileType.File],
      ["data.json", FileType.File],
      ["subdir", FileType.Directory],
    ] as [string, number][])

    _setFsReadFileHandler(async () => toBytes(minimalWalkthrough()))

    const store = new WalkthroughStore()
    store.init(createMockContext())

    const results = await store.loadRepoWalkthroughs()
    // Only data.json should be loaded; readme.md and subdir are skipped
    expect(results).toHaveLength(1)
    expect(results[0].name).toBe("data")

    store.dispose()
  })
})

// ---------------------------------------------------------------------------
// Suite: draft storage (CRUD)
// ---------------------------------------------------------------------------

describe("WalkthroughStore – draft storage", () => {
  it("listDrafts returns empty when no drafts exist", async () => {
    workspace.workspaceFolders = undefined

    const store = new WalkthroughStore()
    store.init(createMockContext())

    const drafts = await store.listDrafts()
    expect(drafts).toEqual([])

    store.dispose()
  })

  it("saveDraft stores and listDrafts retrieves a draft", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders
    const ws = createMockWorkspaceState()
    const ctx = createMockContext(ws)

    const store = new WalkthroughStore()
    store.init(ctx)

    const wt = minimalWalkthrough()
    await store.saveDraft("test-draft", wt)

    const drafts = await store.listDrafts()
    expect(drafts).toHaveLength(1)
    expect(drafts[0].name).toBe("test-draft")
    expect(drafts[0].source).toBe("draft")
    expect(drafts[0].walkthrough.version).toBe("1")
    expect(drafts[0].uri).toBeUndefined()

    store.dispose()
  })

  it("saveDraft rejects invalid walkthrough data", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    const store = new WalkthroughStore()
    store.init(createMockContext())

    const invalidData = { version: "1" } // missing required fields
    await expect(store.saveDraft("bad", invalidData)).rejects.toThrow(
      WalkthroughValidationError,
    )

    // Should not appear in drafts list
    const drafts = await store.listDrafts()
    expect(drafts).toEqual([])

    store.dispose()
  })

  it("saveDraft updates an existing draft", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders
    const ws = createMockWorkspaceState()
    const ctx = createMockContext(ws)

    const store = new WalkthroughStore()
    store.init(ctx)

    const wt1 = minimalWalkthrough()
    await store.saveDraft("my-draft", wt1)

    const wt2 = { ...minimalWalkthrough(), prompt: "Updated prompt" }
    await store.saveDraft("my-draft", wt2)

    const drafts = await store.listDrafts()
    expect(drafts).toHaveLength(1)
    expect(drafts[0].walkthrough.prompt).toBe("Updated prompt")

    store.dispose()
  })

  it("deleteDraft removes a draft", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders
    const ws = createMockWorkspaceState()
    const ctx = createMockContext(ws)

    const store = new WalkthroughStore()
    store.init(ctx)

    await store.saveDraft("to-delete", minimalWalkthrough())

    const deleted = await store.deleteDraft("to-delete")
    expect(deleted).toBe(true)

    const drafts = await store.listDrafts()
    expect(drafts).toEqual([])

    store.dispose()
  })

  it("deleteDraft returns false for non-existent draft", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    const store = new WalkthroughStore()
    store.init(createMockContext())

    const deleted = await store.deleteDraft("nonexistent")
    expect(deleted).toBe(false)

    store.dispose()
  })

  it("getDraft returns a single draft by name", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders
    const ws = createMockWorkspaceState()
    const ctx = createMockContext(ws)

    const store = new WalkthroughStore()
    store.init(ctx)

    await store.saveDraft("my-wt", minimalWalkthrough())

    const draft = await store.getDraft("my-wt")
    expect(draft).toBeDefined()
    expect(draft!.name).toBe("my-wt")
    expect(draft!.source).toBe("draft")

    store.dispose()
  })

  it("getDraft returns undefined for unknown name", async () => {
    workspace.workspaceFolders = undefined

    const store = new WalkthroughStore()
    store.init(createMockContext())

    const draft = await store.getDraft("nope")
    expect(draft).toBeUndefined()

    store.dispose()
  })

  it("multiple drafts can coexist", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders
    const ws = createMockWorkspaceState()
    const ctx = createMockContext(ws)

    const store = new WalkthroughStore()
    store.init(ctx)

    await store.saveDraft("draft-a", minimalWalkthrough())
    await store.saveDraft("draft-b", {
      ...minimalWalkthrough(),
      prompt: "Different prompt",
    })

    const drafts = await store.listDrafts()
    expect(drafts).toHaveLength(2)
    const names = drafts.map((d) => d.name).sort()
    expect(names).toEqual(["draft-a", "draft-b"])

    store.dispose()
  })
})

// ---------------------------------------------------------------------------
// Suite: loadAll (combined)
// ---------------------------------------------------------------------------

describe("WalkthroughStore – loadAll", () => {
  it("combines repo and draft walkthroughs", async () => {
    const wt = minimalWalkthrough()

    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    _setFsReadDirectoryHandler(async () => [
      ["repo-wt.json", FileType.File],
    ] as [string, number][])

    _setFsReadFileHandler(async () => toBytes(wt))

    const ws = createMockWorkspaceState()
    const ctx = createMockContext(ws)

    const store = new WalkthroughStore()
    store.init(ctx)

    await store.saveDraft("local-draft", wt)

    const all = await store.loadAll()
    expect(all).toHaveLength(2)

    // Repo entries first, then drafts
    expect(all[0].source).toBe("repo")
    expect(all[0].name).toBe("repo-wt")
    expect(all[1].source).toBe("draft")
    expect(all[1].name).toBe("local-draft")

    store.dispose()
  })
})

// ---------------------------------------------------------------------------
// Suite: error handling
// ---------------------------------------------------------------------------

describe("WalkthroughStore – error handling", () => {
  it("throws if draft methods called before init()", async () => {
    const store = new WalkthroughStore()
    // No init() call

    await expect(store.listDrafts()).rejects.toThrow("not initialised")
    await expect(store.saveDraft("x", minimalWalkthrough())).rejects.toThrow(
      "not initialised",
    )
    await expect(store.deleteDraft("x")).rejects.toThrow("not initialised")

    store.dispose()
  })
})

// ---------------------------------------------------------------------------
// Suite: saveToRepo (draft → .crumbpath/*.json)
// ---------------------------------------------------------------------------

describe("WalkthroughStore – saveToRepo", () => {
  it("saves a draft to .crumbpath/<name>.json and removes the draft", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    // stat should throw (file does not exist yet)
    _setFsStatHandler(async () => {
      throw new Error("ENOENT")
    })

    let writtenUri: unknown
    let writtenContent: Uint8Array | undefined
    _setFsWriteFileHandler(async (uri: unknown, content: Uint8Array) => {
      writtenUri = uri
      writtenContent = content
    })

    const ws = createMockWorkspaceState()
    const ctx = createMockContext(ws)
    const store = new WalkthroughStore()
    store.init(ctx)

    const wt = minimalWalkthrough()
    await store.saveDraft("my-wt", wt)

    const uri = await store.saveToRepo("my-wt")
    expect(uri).toBeDefined()
    expect((uri as { fsPath: string }).fsPath).toContain(".crumbpath/my-wt.json")

    // The file should have been written
    expect(writtenUri).toBeDefined()
    expect(writtenContent).toBeDefined()
    const parsed = JSON.parse(new TextDecoder().decode(writtenContent!))
    expect(parsed.version).toBe("1")

    // The draft should have been removed
    const drafts = await store.listDrafts()
    expect(drafts).toHaveLength(0)

    store.dispose()
  })

  it("throws when draft does not exist", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    const store = new WalkthroughStore()
    store.init(createMockContext())

    await expect(store.saveToRepo("nonexistent")).rejects.toThrow("not found")

    store.dispose()
  })

  it("throws when no workspace folder is open", async () => {
    const ws = createMockWorkspaceState()
    const ctx = createMockContext(ws)
    const store = new WalkthroughStore()
    store.init(ctx)

    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders
    await store.saveDraft("my-wt", minimalWalkthrough())

    // Simulate workspace closing before the repo save attempt
    workspace.workspaceFolders = undefined

    await expect(store.saveToRepo("my-wt")).rejects.toThrow("no workspace folder")

    store.dispose()
  })

  it("throws on name collision when overwrite is false", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    // stat succeeds → file exists → collision
    _setFsStatHandler(async () => ({ type: 1 /* File */ }))

    const ws = createMockWorkspaceState()
    const ctx = createMockContext(ws)
    const store = new WalkthroughStore()
    store.init(ctx)

    await store.saveDraft("collision", minimalWalkthrough())

    await expect(store.saveToRepo("collision")).rejects.toThrow("already exists")

    // Draft should still be present (not deleted on collision)
    const drafts = await store.listDrafts()
    expect(drafts).toHaveLength(1)

    store.dispose()
  })

  it("overwrites existing file when overwrite is true", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders

    // stat succeeds → file exists, but overwrite=true
    _setFsStatHandler(async () => ({ type: 1 }))

    let written = false
    _setFsWriteFileHandler(async () => {
      written = true
    })

    const ws = createMockWorkspaceState()
    const ctx = createMockContext(ws)
    const store = new WalkthroughStore()
    store.init(ctx)

    await store.saveDraft("overwrite-me", minimalWalkthrough())

    const uri = await store.saveToRepo("overwrite-me", true)
    expect(uri).toBeDefined()
    expect(written).toBe(true)

    // Draft should be removed after successful save
    const drafts = await store.listDrafts()
    expect(drafts).toHaveLength(0)

    store.dispose()
  })

  it("getDraftRaw returns raw data for an existing draft", async () => {
    workspace.workspaceFolders = [
      { uri: { fsPath: "/workspace" }, name: "ws", index: 0 },
    ] as unknown as typeof workspace.workspaceFolders
    const ws = createMockWorkspaceState()
    const ctx = createMockContext(ws)
    const store = new WalkthroughStore()
    store.init(ctx)

    const wt = minimalWalkthrough()
    await store.saveDraft("raw-test", wt)

    const raw = store.getDraftRaw("raw-test")
    expect(raw).toBeDefined()
    expect((raw as Record<string, unknown>).version).toBe("1")

    store.dispose()
  })

  it("getDraftRaw returns undefined for non-existent draft", () => {
    workspace.workspaceFolders = undefined
    const store = new WalkthroughStore()
    store.init(createMockContext())

    const raw = store.getDraftRaw("nope")
    expect(raw).toBeUndefined()

    store.dispose()
  })
})
