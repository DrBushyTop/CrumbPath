// ---------------------------------------------------------------------------
// Bundled OpenCode config helpers (plan section 9 – Security + Permissions)
//
// The extension ships a locked-down OpenCode config directory at
// `resources/opencode-config/`. When spawning `opencode`, set the env var
//   OPENCODE_CONFIG_DIR = getOpenCodeConfigDir(context)
// so that the walkthrough agent's permission rules are merged in.
//
// Spec: docs/walkthrough-extension/opencode-integration.md#L53
// ---------------------------------------------------------------------------

import * as path from "node:path"

/**
 * Return the absolute path to the extension-bundled OpenCode config directory.
 *
 * @param extensionPath - `context.extensionPath` from the VS Code
 *   `ExtensionContext` passed to `activate()`.
 */
export function getOpenCodeConfigDir(extensionPath: string): string {
  return path.join(extensionPath, "resources", "opencode-config")
}
