// ---------------------------------------------------------------------------
// Unit tests – Security + Permissions (plan section 9)
//
// Validates that the bundled OpenCode config directory ships a walkthrough
// agent whose permissions:
//   - deny edits outside `.crumbpath/**`
//   - allow edits under `.crumbpath/**`
//   - deny `bash`
//   - deny `external_directory`
//
// Spec: docs/walkthrough-extension/opencode-integration.md#L71
//        implementation_plan.md#L158
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import * as path from "node:path"

import {
  loadBundledConfig,
  isEditAllowed,
  matchGlob,
  stripJsoncComments,
} from "../../opencode/permissions.js"
import { getOpenCodeConfigDir } from "../../opencode/configDir.js"

// ---------------------------------------------------------------------------
// Resolve the bundled config directory relative to the repo root.
// In unit tests the extension is not installed, so we derive the path from
// the file system rather than from `context.extensionPath`.
// ---------------------------------------------------------------------------

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..")
const CONFIG_DIR = path.join(REPO_ROOT, "resources", "opencode-config")

// ---------------------------------------------------------------------------
// Config loading
// ---------------------------------------------------------------------------

describe("bundled opencode config", () => {
  it("loads the JSONC config without errors", () => {
    const config = loadBundledConfig(CONFIG_DIR)
    expect(config).toBeDefined()
    expect(config.agent).toBeDefined()
  })

  it("defines a walkthrough agent", () => {
    const config = loadBundledConfig(CONFIG_DIR)
    expect(config.agent!.walkthrough).toBeDefined()
    expect(config.agent!.walkthrough.permission).toBeDefined()
  })

  it("walkthrough agent has a description", () => {
    const config = loadBundledConfig(CONFIG_DIR)
    const agent = config.agent!.walkthrough as Record<string, unknown>
    expect(typeof agent.description).toBe("string")
    expect((agent.description as string).length).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// Edit permission rules
// ---------------------------------------------------------------------------

describe("walkthrough agent edit permissions", () => {
  const config = loadBundledConfig(CONFIG_DIR)
  const perm = config.agent!.walkthrough.permission!

  // Paths that MUST be denied (outside .crumbpath/**)
  const deniedPaths = [
    "README.md",
    "src/main.ts",
    "package.json",
    ".env",
    "docs/README.md",
    "node_modules/foo/index.js",
    ".crumbpathExtra/file.md", // sneaky near-miss
    "crumbpath/file.md",       // no leading dot
  ]

  for (const p of deniedPaths) {
    it(`denies edit to "${p}"`, () => {
      expect(isEditAllowed(perm, p)).toBe(false)
    })
  }

  // Paths that MUST be allowed (under .crumbpath/**)
  const allowedPaths = [
    ".crumbpath/walkthrough.json",
    ".crumbpath/steps/step1.md",
    ".crumbpath/deep/nested/file.txt",
  ]

  for (const p of allowedPaths) {
    it(`allows edit to "${p}"`, () => {
      expect(isEditAllowed(perm, p)).toBe(true)
    })
  }
})

// ---------------------------------------------------------------------------
// Bash + external_directory permissions
// ---------------------------------------------------------------------------

describe("walkthrough agent non-edit permissions", () => {
  const config = loadBundledConfig(CONFIG_DIR)
  const perm = config.agent!.walkthrough.permission!

  it("denies bash", () => {
    expect(perm.bash).toBe("deny")
  })

  it("denies external_directory", () => {
    expect(perm.external_directory).toBe("deny")
  })
})

// ---------------------------------------------------------------------------
// Task sub-agent permissions
// ---------------------------------------------------------------------------

describe("walkthrough agent task permissions", () => {
  const config = loadBundledConfig(CONFIG_DIR)
  const perm = config.agent!.walkthrough.permission!

  it("defines task permission rules", () => {
    expect(perm.task).toBeDefined()
    expect(typeof perm.task).toBe("object")
  })

  it("denies unknown task sub-agents by default", () => {
    const task = perm.task as Record<string, "allow" | "deny">
    expect(task["*"]).toBe("deny")
  })

  it("allows explore sub-agent", () => {
    const task = perm.task as Record<string, "allow" | "deny">
    expect(task.explore).toBe("allow")
  })

  it("allows general sub-agent", () => {
    const task = perm.task as Record<string, "allow" | "deny">
    expect(task.general).toBe("allow")
  })
})

// ---------------------------------------------------------------------------
// matchGlob utility
// ---------------------------------------------------------------------------

describe("matchGlob", () => {
  it("matches directory/** pattern", () => {
    expect(matchGlob(".crumbpath/**", ".crumbpath/foo.json")).toBe(true)
    expect(matchGlob(".crumbpath/**", ".crumbpath/a/b/c")).toBe(true)
  })

  it("does not match unrelated paths for dir/**", () => {
    expect(matchGlob(".crumbpath/**", "src/main.ts")).toBe(false)
    expect(matchGlob(".crumbpath/**", "crumbpath/foo")).toBe(false)
  })

  it("matches exact literal patterns", () => {
    expect(matchGlob("README.md", "README.md")).toBe(true)
    expect(matchGlob("README.md", "src/README.md")).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// stripJsoncComments utility
// ---------------------------------------------------------------------------

describe("stripJsoncComments", () => {
  it("strips single-line comments", () => {
    const input = '{ "a": 1 // comment\n}'
    expect(JSON.parse(stripJsoncComments(input))).toEqual({ a: 1 })
  })

  it("strips block comments", () => {
    const input = '{ "a": /* block */ 1 }'
    expect(JSON.parse(stripJsoncComments(input))).toEqual({ a: 1 })
  })

  it("handles mixed comments", () => {
    const input = `{
      // line comment
      "x": 42, /* block */
      "y": true
    }`
    expect(JSON.parse(stripJsoncComments(input))).toEqual({ x: 42, y: true })
  })

  it("preserves URLs inside string values", () => {
    const input = '{ "$schema": "https://opencode.ai/config.json" }'
    expect(JSON.parse(stripJsoncComments(input))).toEqual({
      $schema: "https://opencode.ai/config.json",
    })
  })

  it("preserves escaped quotes inside strings", () => {
    const input = '{ "a": "he said \\"hi\\"" // comment\n}'
    const parsed = JSON.parse(stripJsoncComments(input))
    expect(parsed.a).toBe('he said "hi"')
  })
})

// ---------------------------------------------------------------------------
// getOpenCodeConfigDir helper
// ---------------------------------------------------------------------------

describe("getOpenCodeConfigDir", () => {
  it("returns path under extensionPath/resources/opencode-config", () => {
    const result = getOpenCodeConfigDir("/mock/extension")
    expect(result).toBe(path.join("/mock/extension", "resources", "opencode-config"))
  })
})
