import { describe, it, expect } from "vitest"

describe("extension module", () => {
  it("exports activate and deactivate", async () => {
    // Dynamically import only the module shape — vscode APIs are mocked away by vitest
    // This is a smoke test that the module can be loaded and has the right exports.
    // Full integration tests run inside the VS Code Extension Host (see integration/).
    const mod = await import("../../extension.js")
    expect(typeof mod.activate).toBe("function")
    expect(typeof mod.deactivate).toBe("function")
  })
})
