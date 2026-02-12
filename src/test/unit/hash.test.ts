// ---------------------------------------------------------------------------
// Unit tests: hash utilities (Layer 1)
// Tests normaliseText, stableHash, and stableSetHash determinism.
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import { normaliseText, stableHash, stableSetHash } from "../../walkthrough/hash.js"

describe("normaliseText", () => {
  it("collapses multiple spaces to single space", () => {
    expect(normaliseText("hello    world")).toBe("hello world")
  })

  it("collapses tabs, newlines, and mixed whitespace", () => {
    expect(normaliseText("function\n  greet()\t{\n}")).toBe("function greet() { }")
  })

  it("trims leading and trailing whitespace", () => {
    expect(normaliseText("  hello  ")).toBe("hello")
  })

  it("handles empty string", () => {
    expect(normaliseText("")).toBe("")
  })

  it("preserves single words", () => {
    expect(normaliseText("hello")).toBe("hello")
  })
})

describe("stableHash", () => {
  it("returns a hex string", () => {
    const hash = stableHash("hello")
    expect(hash).toMatch(/^[0-9a-f]{64}$/) // SHA-256 = 64 hex chars
  })

  it("is deterministic", () => {
    const a = stableHash("function greet() {}")
    const b = stableHash("function greet() {}")
    expect(a).toBe(b)
  })

  it("is whitespace-insensitive", () => {
    const a = stableHash("function greet()  { }")
    const b = stableHash("function  greet()  {\n}")
    expect(a).toBe(b)
  })

  it("produces different hashes for different content", () => {
    const a = stableHash("function a() {}")
    const b = stableHash("function b() {}")
    expect(a).not.toBe(b)
  })
})

describe("stableSetHash", () => {
  it("is order-independent", () => {
    const a = stableSetHash(["foo", "bar", "baz"])
    const b = stableSetHash(["baz", "foo", "bar"])
    expect(a).toBe(b)
  })

  it("is deterministic", () => {
    const a = stableSetHash(["x", "y"])
    const b = stableSetHash(["x", "y"])
    expect(a).toBe(b)
  })

  it("differs for different sets", () => {
    const a = stableSetHash(["a", "b"])
    const b = stableSetHash(["a", "c"])
    expect(a).not.toBe(b)
  })

  it("handles empty array", () => {
    const hash = stableSetHash([])
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
  })
})
