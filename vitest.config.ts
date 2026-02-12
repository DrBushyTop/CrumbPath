import { defineConfig } from "vitest/config"
import path from "node:path"

export default defineConfig({
  test: {
    include: ["src/test/unit/**/*.test.ts"],
    environment: "node",
    alias: {
      vscode: path.resolve(__dirname, "src/test/unit/__mocks__/vscode.ts"),
    },
  },
})
