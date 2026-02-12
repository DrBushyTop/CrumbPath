// ---------------------------------------------------------------------------
// Unit tests: drift detection scaffold (Layer 1)
// Spec: docs/walkthrough-extension/verification-plan.md#L42
//
// Drift detection is not yet implemented. This file scaffolds the test
// structure so it can be filled in when the drift module lands.
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import type { DriftStatus } from "../../walkthrough/types.js"

// ---------------------------------------------------------------------------
// Placeholder — uncomment and expand when drift module exists
// ---------------------------------------------------------------------------

// import { detectDrift } from "../../walkthrough/drift.js"

describe("drift detection (scaffolded)", () => {
  it("DriftStatus type covers all expected values", () => {
    // Compile-time check: ensure the DriftStatus union has the expected members.
    const statuses: DriftStatus[] = [
      "unchanged",
      "changed",
      "moved",
      "missing",
      "flow_changed",
    ]
    expect(statuses).toHaveLength(5)
  })

  it.todo("reports 'unchanged' when fingerprint matches current source")
  it.todo("reports 'changed' when textHash differs")
  it.todo("reports 'moved' when symbol is found at a different range")
  it.todo("reports 'missing' when file no longer exists")
  it.todo("reports 'flow_changed' when edge hashes differ")
})
