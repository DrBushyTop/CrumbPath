// ---------------------------------------------------------------------------
// Unit tests: schema validation of fixture files (Layer 0)
// Ensures all fixture walkthrough JSON files pass Zod schema validation.
// Spec: docs/walkthrough-extension/verification-plan.md#L30
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { resolve, join } from "node:path"
import { parseWalkthroughJson } from "../../walkthrough/parseWalkthrough.js"

// ---------------------------------------------------------------------------
// Discover all .crumbpath/*.json fixtures
// ---------------------------------------------------------------------------

const FIXTURES_ROOT = resolve(__dirname, "../fixtures")

/** Recursively find all .crumbpath/*.json files under a directory. */
function findWalkthroughJsonFiles(dir: string): string[] {
  const results: string[] = []
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        results.push(...findWalkthroughJsonFiles(fullPath))
      } else if (
        entry.isFile() &&
        entry.name.endsWith(".json") &&
        fullPath.includes(".crumbpath")
      ) {
        results.push(fullPath)
      }
    }
  } catch {
    // directory may not exist yet
  }
  return results
}

const fixtureFiles = findWalkthroughJsonFiles(FIXTURES_ROOT)

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Layer 0: fixture walkthrough JSON schema validation", () => {
  it("discovers at least one fixture file", () => {
    expect(fixtureFiles.length).toBeGreaterThanOrEqual(1)
  })

  for (const filePath of fixtureFiles) {
    const relativePath = filePath.replace(FIXTURES_ROOT + "/", "")

    it(`validates ${relativePath}`, () => {
      const text = readFileSync(filePath, "utf-8")
      const raw = JSON.parse(text)
      // Should not throw
      const wt = parseWalkthroughJson(raw, relativePath)
      expect(wt.version).toBeTruthy()
      expect(wt.nodes.length).toBeGreaterThanOrEqual(1)
      expect(wt.steps.length).toBeGreaterThanOrEqual(1)
    })
  }
})
