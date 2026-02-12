# OpenCode Integration Notes

This extension treats OpenCode as an external dependency and uses it primarily for analysis.

## Requirement: `opencode` Installed

The extension host must be able to execute `opencode`:

- Local VS Code: install `opencode` locally.
- Remote SSH / devcontainer / Codespaces: install `opencode` in that remote environment.

On activation, verify with a fast check (e.g. `opencode --version`). If missing, show an error with install instructions.

Decision:

- The extension depends on the user having `opencode` installed in the environment where the VS Code extension host runs.
- We do not vendor an `opencode` binary with the extension.

## How We Invoke OpenCode (CLI vs Server)

There are two viable integration modes:

1) CLI mode: spawn `opencode run ...` with `cwd` set to the VS Code workspace root.
   - Pros: no long-lived process; starts only when the user runs a command.
   - Cons: harder to guarantee structured JSON output (no direct `outputFormat` flag today).

2) Server mode: start `opencode serve` lazily, then call HTTP APIs via `@opencode-ai/sdk`.
   - Pros: clean programmatic control (typed APIs), supports structured output with JSON schema, easy per-request workspace targeting.
   - Cons: requires managing a background process (but can be started only when needed and stopped on idle).

Recommendation (V1): server mode with lazy lifecycle.

- Start `opencode serve` only when a walkthrough operation is invoked.
- Keep it alive for a short idle TTL (e.g. 5-15 minutes) to avoid repeated cold boots.
- If server start fails (port conflicts, locked-down environment), fall back to CLI mode.

## How Workspace Context Is Selected

OpenCode server routes wrap requests in an `Instance` based on a directory value:

- query param: `?directory=<path>`
- header: `x-opencode-directory: <path>`

The JS SDK (`createOpencodeClient`) supports this via a `directory` option which sets `x-opencode-directory`.

Implication for the extension:

- Start one `opencode` server process and reuse it across workspaces.
- For each request, set `directory` to the current VS Code workspace root.

This avoids relying on process `cwd` and works well for multi-root workspaces.

## Shipping Extension Agent Configs

OpenCode merges configuration from multiple sources, including a custom config directory.

Use `OPENCODE_CONFIG_DIR` to point at an extension-bundled directory that contains:

- `agents/` (walkthrough-related agents)
- `commands/` (optional convenience commands)
- `plugins/` (optional tools)
- optional `opencode.json` / `opencode.jsonc` overrides

This directory is merged with user and project config, with `OPENCODE_CONFIG_DIR` having high precedence.

Recommended approach:

- Bundle a minimal config directory with the extension (do not write into the repo).
- Allow repo-local `.opencode/` and `opencode.json` to further customize behavior.

## Restricting Write/Exec for Walkthrough Agents

Walkthrough generation should run with a locked-down permission profile.

Policy:

- deny all edits by default
- allow edits only under `walkthroughs/**`
- deny `bash` by default
- deny `external_directory` by default

Example (bundled in `OPENCODE_CONFIG_DIR/opencode.jsonc`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "agent": {
    "walkthrough": {
      "description": "Generate codebase walkthrough artifacts",
      "permission": {
        "edit": {
          "*": "deny",
          "walkthroughs/**": "allow"
        },
        "bash": "deny",
        "external_directory": "deny",

        // Allow limited subagent orchestration if the walkthrough agent uses it.
        // Tighten this list as soon as we know which subagents are actually needed.
        "task": {
          "*": "deny",
          "explore": "allow",
          "general": "allow"
        }
      }
    }
  }
}
```

Note: writing to VS Code extension storage should be done by the extension itself. Keep OpenCode writes scoped to `walkthroughs/**`.

## Using the User's Default Model

- Default: rely on merged OpenCode config (do not specify a model explicitly).
- Optional extension setting: `opencodeWalkthrough.model` overrides the model used for walkthrough generation/regeneration.
  - Prefer per-request overrides (e.g. set `model` in the request body) rather than rewriting config files.
