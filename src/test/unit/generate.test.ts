import { describe, it, expect } from "vitest"
import { slugify, buildRunArgs, defaultTimestampName } from "../../opencode/generate.js"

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
      const args = buildRunArgs("my prompt", "my-title", undefined, false, 13749)

      expect(args).toEqual([
        "run",
        "my prompt",
        "--agent",
        "walkthrough",
        "--title",
        "my-title",
      ])
    })

    it("includes --model when model override is set", () => {
      const args = buildRunArgs(
        "my prompt",
        "my-title",
        "anthropic/claude-4",
        false,
        13749,
      )

      expect(args).toContain("--model")
      expect(args).toContain("anthropic/claude-4")
    })

    it("includes --attach when server is running", () => {
      const args = buildRunArgs("my prompt", "my-title", undefined, true, 8080)

      expect(args).toContain("--attach")
      expect(args).toContain("http://127.0.0.1:8080")
    })

    it("includes both --model and --attach when applicable", () => {
      const args = buildRunArgs("prompt", "my-title", "gpt-4", true, 9999)

      expect(args).toContain("--model")
      expect(args).toContain("gpt-4")
      expect(args).toContain("--attach")
      expect(args).toContain("http://127.0.0.1:9999")
    })
  })

  // --- defaultTimestampName --------------------------------------------------

  describe("defaultTimestampName()", () => {
    it("generates a name in walkthrough-YYYYMMDD-HHMM format", () => {
      const date = new Date(2026, 1, 13, 14, 30) // Feb 13, 2026 14:30
      expect(defaultTimestampName(date)).toBe("walkthrough-20260213-1430")
    })

    it("zero-pads single-digit months, days, hours, and minutes", () => {
      const date = new Date(2026, 0, 5, 3, 7) // Jan 5, 2026 03:07
      expect(defaultTimestampName(date)).toBe("walkthrough-20260105-0307")
    })

    it("handles midnight (00:00)", () => {
      const date = new Date(2026, 11, 31, 0, 0) // Dec 31, 2026 00:00
      expect(defaultTimestampName(date)).toBe("walkthrough-20261231-0000")
    })

    it("uses current date when no argument is provided", () => {
      const result = defaultTimestampName()
      expect(result).toMatch(/^walkthrough-\d{8}-\d{4}$/)
    })
  })
})
