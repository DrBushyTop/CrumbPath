import { describe, it, expect } from "vitest"
import { slugify, buildRunArgs } from "../../opencode/generate.js"

// ---------------------------------------------------------------------------
// Tests for generate.ts helper functions
// ---------------------------------------------------------------------------

describe("generate helpers", () => {
  // --- slugify --------------------------------------------------------------

  describe("slugify()", () => {
    it("converts a natural-language prompt to a slug", () => {
      expect(slugify("explain how the ordering process works")).toBe(
        "explain-how-the-ordering-process-works",
      )
    })

    it("removes special characters", () => {
      expect(slugify("What's the auth flow?")).toBe("whats-the-auth-flow")
    })

    it("collapses multiple spaces and dashes", () => {
      expect(slugify("  hello   world  ")).toBe("hello-world")
    })

    it("truncates to 60 characters", () => {
      const long = "a".repeat(100)
      expect(slugify(long).length).toBeLessThanOrEqual(60)
    })

    it("handles empty string", () => {
      expect(slugify("")).toBe("")
    })

    it("lowercases input", () => {
      expect(slugify("Hello World")).toBe("hello-world")
    })
  })

  // --- buildRunArgs ---------------------------------------------------------

  describe("buildRunArgs()", () => {
    it("builds basic args without model override or server", () => {
      const args = buildRunArgs("my prompt", undefined, false, 13749)

      expect(args).toEqual([
        "run",
        "--agent",
        "walkthrough",
        "--prompt",
        "my prompt",
      ])
    })

    it("includes --model when model override is set", () => {
      const args = buildRunArgs("my prompt", "anthropic/claude-4", false, 13749)

      expect(args).toContain("--model")
      expect(args).toContain("anthropic/claude-4")
    })

    it("includes --attach when server is running", () => {
      const args = buildRunArgs("my prompt", undefined, true, 8080)

      expect(args).toContain("--attach")
      expect(args).toContain("http://127.0.0.1:8080")
    })

    it("includes both --model and --attach when applicable", () => {
      const args = buildRunArgs("prompt", "gpt-4", true, 9999)

      expect(args).toContain("--model")
      expect(args).toContain("gpt-4")
      expect(args).toContain("--attach")
      expect(args).toContain("http://127.0.0.1:9999")
    })
  })
})
