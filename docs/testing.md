# Testing

This repo uses a layered test setup so you can choose fast checks locally or a
full extension-host run when needed.

## Prerequisites

- Bun
- VS Code (downloaded automatically by `@vscode/test-cli` on first run)
- Optional for E2E walkthrough generation: `opencode` installed and on PATH

Install deps:

```bash
bun install
```

## Layer 0 (fast): typecheck + lint + fixture schema validation

```bash
bun run test:layer0
```

Equivalent individual commands:

```bash
bun run typecheck
bun run lint
bun run validate:schema
```

## Layer 1: unit tests (Vitest)

```bash
bun run test
```

Watch mode:

```bash
bun run test:watch
```

## Layer 2: extension host integration tests (VS Code + Mocha)

Runs Mocha tests inside a real VS Code Extension Development Host.

```bash
bun run test:integration
```

What it does:

1. `bun run build` bundles the extension to `dist/`
2. `bun run compile-tests` compiles integration tests to `out/` using `tsconfig.test.json`
3. `vscode-test` launches VS Code and runs `out/src/test/integration/**/*.test.js`

Configuration:

- `.vscode-test.mjs` selects:
  - `files: "out/src/test/integration/**/*.test.js"`
  - `workspaceFolder: "src/test/fixtures/sample-workspace"`

## E2E: walkthrough generation quality (real OpenCode, opt-in)

These tests exercise `crumbpath.generate` end-to-end against THIS repo (repo root
opened as the workspace) and persist the produced walkthrough artifacts for
review.

Run:

```bash
CRUMBPATH_E2E_OPENCODE=1 \
CRUMBPATH_E2E_MODEL=azure-openai-sponsored/gpt-5.1-region \
bun run test:e2e:walkthroughs
```

Notes:

- Requires `opencode --version` to succeed.
- May incur model cost.
- Uses `.vscode-test.e2e.mjs` (workspaceFolder `.` and files `out/src/test/e2e/**/*.test.js`).
- Artifacts are written to `e2e-artifacts/walkthroughs/`.

Artifacts you should expect after a run:

- `e2e-artifacts/walkthroughs/e2e-ext-generate.json` + `.md`
- `e2e-artifacts/walkthroughs/e2e-ext-webview.json` + `.md`
- `e2e-artifacts/walkthroughs/e2e-ext-drift.json` + `.md`
