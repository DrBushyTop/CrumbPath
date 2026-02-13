import { defineConfig } from "@vscode/test-cli"

// E2E (opt-in): opens the repo root as the workspace folder.
// Intended for walkthrough-generation quality checks that need access
// to the extension source code.

export default defineConfig({
  files: "out/src/test/e2e/**/*.test.js",
  workspaceFolder: ".",
  mocha: {
    timeout: 20_000,
  },
})
