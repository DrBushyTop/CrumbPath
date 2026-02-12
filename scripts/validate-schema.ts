#!/usr/bin/env node
// ---------------------------------------------------------------------------
// validate-schema.ts — Layer 0: validate .crumbpath/*.json files against
// the Zod schema. Used in CI and as a standalone pre-commit check.
//
// Usage:
//   bun scripts/validate-schema.ts <file-or-glob...>
//   bun scripts/validate-schema.ts src/test/fixtures/**/.crumbpath/*.json
//
// Exit codes:
//   0 — all files valid
//   1 — one or more files invalid
//   2 — usage error (no files specified)
// ---------------------------------------------------------------------------

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseWalkthroughJson, WalkthroughValidationError } from "../src/walkthrough/parseWalkthrough.js"

const args = process.argv.slice(2)

if (args.length === 0) {
  console.error("Usage: bun scripts/validate-schema.ts <file ...>")
  console.error("  Validates walkthrough JSON files against the Zod schema.")
  process.exit(2)
}

let failures = 0
let successes = 0

for (const arg of args) {
  const filePath = resolve(arg)
  const fileName = arg // keep the user-provided name for messages

  try {
    const raw = JSON.parse(readFileSync(filePath, "utf-8"))
    parseWalkthroughJson(raw, fileName)
    successes++
    console.log(`  ✔ ${fileName}`)
  } catch (err) {
    if (err instanceof WalkthroughValidationError) {
      failures++
      console.error(`  ✘ ${fileName}`)
      for (const issue of err.issues) {
        console.error(`      ${issue.path}: ${issue.message}`)
      }
    } else if (err instanceof SyntaxError) {
      failures++
      console.error(`  ✘ ${fileName} — invalid JSON: ${err.message}`)
    } else {
      failures++
      console.error(`  ✘ ${fileName} — ${err}`)
    }
  }
}

console.log()
console.log(`Schema validation: ${successes} passed, ${failures} failed`)

if (failures > 0) {
  process.exit(1)
}
