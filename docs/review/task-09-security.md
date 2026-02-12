# Task 09 — Security + Permissions (Walkthrough Agent)

Reviewer: coder-agent  
Date: 2026-02-12  
Plan section: `implementation_plan.md#L216-L231`  
Spec refs:
- `docs/walkthrough-extension/opencode-integration.md#L53` (bundled config dir)
- `docs/walkthrough-extension/opencode-integration.md#L71` (permission lockdown)
- `docs/walkthrough-extension/open-questions.md#L131` (agent permissions decision)

**Last updated:** 2026-02-12 — `OPENCODE_CONFIG_DIR` now wired at runtime

---

## Checklist Items

### 9.1 — Bundle an OpenCode config directory with a dedicated `walkthrough` agent

**Status: PASS**

Evidence:
- Config file exists at `resources/opencode-config/opencode.jsonc`.
- Contains an `agent.walkthrough` block with `description` and `permission` fields.
- Helper `getOpenCodeConfigDir(extensionPath)` in `src/opencode/configDir.ts` returns `<extensionPath>/resources/opencode-config`.
- `.vscodeignore` explicitly includes resources via `!resources/**` (line 21), so the config directory is shipped in the packaged VSIX.
- Config loader `loadBundledConfig()` in `src/opencode/permissions.ts` reads and parses the JSONC file (with comment stripping).

### 9.2 — Agent permissions locked down

**Status: PASS**

Evidence (`resources/opencode-config/opencode.jsonc`):

```jsonc
"permission": {
  "edit": {
    "*": "deny",
    ".crumbpath/**": "allow"
  },
  "bash": "deny",
  "external_directory": "deny",
  "task": {
    "*": "deny",
    "explore": "allow",
    "general": "allow"
  }
}
```

| Rule                              | Expected | Actual | Verdict |
|-----------------------------------|----------|--------|---------|
| `edit.*` = deny (default)         | deny     | deny   | PASS    |
| `edit .crumbpath/**` = allow      | allow    | allow  | PASS    |
| `bash` = deny                     | deny     | deny   | PASS    |
| `external_directory` = deny       | deny     | deny   | PASS    |
| `task.*` = deny (default)         | deny     | deny   | PASS    |
| `task.explore` = allow            | allow    | allow  | PASS    |
| `task.general` = allow            | allow    | allow  | PASS    |

All three core requirements (edit `.crumbpath/**` only, deny bash, deny external_directory) match spec exactly.

### 9.3 — Extension (not OpenCode) writes to VS Code extension storage

**Status: PASS**

Evidence:
- Draft walkthrough storage uses `ctx.workspaceState.get/update` exclusively in `src/walkthrough/store.ts`.
- No `workspaceState` or `globalState` writes occur inside `src/opencode/bridge.ts` or any opencode-facing module.
- The bundled config restricts OpenCode writes to `.crumbpath/**` only; VS Code storage writes are entirely within the extension process.

### 9.4 (Verification) — Unit test: ensure bundled agent config denies edits outside `.crumbpath/**`

**Status: PASS**

Evidence — `src/test/unit/opencodePermissions.test.ts`:

| Test suite | What it tests |
|---|---|
| `bundled opencode config` | Loads JSONC without errors; defines `walkthrough` agent; agent has description |
| `walkthrough agent edit permissions` | 8 denied paths + 3 allowed paths |
| `walkthrough agent non-edit permissions` | `bash` = deny, `external_directory` = deny |
| `walkthrough agent task permissions` | `task.*` = deny, `task.explore` = allow, `task.general` = allow |
| `matchGlob` | `.crumbpath/**` matches nested paths; rejects unrelated paths |
| `stripJsoncComments` | Single-line, block, mixed comments; preserves URLs |
| `getOpenCodeConfigDir` | Returns `<extensionPath>/resources/opencode-config` |

### 9.5 — `OPENCODE_CONFIG_DIR` wired at runtime

**Status: PASS** (newly implemented)

Evidence:
- `extension.ts` imports `getOpenCodeConfigDir` and passes it to `OpenCodeBridge` constructor:
  ```ts
  const configDir = getOpenCodeConfigDir(context.extensionPath)
  bridge = new OpenCodeBridge({ configDir })
  ```
- `bridge.ts` constructor stores `_configDir` and uses it in two places:
  - `_startServer()` — sets `OPENCODE_CONFIG_DIR` in spawn env for `opencode serve`
  - `runCli()` — sets `OPENCODE_CONFIG_DIR` in spawn env for `opencode run`
- Unit tests in `opencode-bridge.test.ts` verify:
  - `configDir` accessor returns configured value
  - `runCli()` propagates `OPENCODE_CONFIG_DIR` to spawn environment
  - Extra env vars are merged correctly

---

## Previously Identified Gaps — Resolution

### GAP-1: `OPENCODE_CONFIG_DIR` env var is not wired at spawn time

**Status: RESOLVED**

The config directory is now wired end-to-end:
1. `extension.ts` reads `context.extensionPath` and calls `getOpenCodeConfigDir()`
2. The result is passed to `OpenCodeBridge({ configDir })` constructor
3. Both `opencode serve` and `opencode run` spawns include `OPENCODE_CONFIG_DIR` in their environment
4. Unit tests verify the env propagation

### GAP-2: No integration test verifying runtime env-var propagation

**Status: MITIGATED**

Unit tests now verify that:
- `runCli()` passes `OPENCODE_CONFIG_DIR` in the spawn options `env`
- `configDir` accessor exposes the configured value
- Extra env vars merge correctly with the config dir env

A full integration test requiring a live `opencode` binary is not included (would require network access), but the unit test coverage provides confidence that the env var is correctly propagated.

---

## Notes

1. The permission evaluation module (`src/opencode/permissions.ts`) is well-designed: it exports types (`AgentPermission`, `OpenCodeConfig`), a config loader, and a `matchGlob` utility, all independently testable.
2. The `matchGlob` implementation is intentionally minimal (handles `dir/**` and exact match only). This is sufficient for the shipped patterns.
3. The `task` permission block (deny `*`, allow `explore`/`general`) goes beyond the minimum spec requirement — a reasonable defense-in-depth addition.
4. All security-relevant env wiring is now in place for the generation pipeline.
