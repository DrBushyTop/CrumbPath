import { defineConfig } from "@vscode/test-cli"

export default defineConfig({
  files: "out/src/test/integration/**/*.test.js",
  workspaceFolder: "src/test/fixtures/sample-workspace",
  mocha: {
    timeout: 20_000,
  },
})
