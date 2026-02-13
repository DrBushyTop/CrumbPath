import { type ChildProcess, spawn, execFile } from "node:child_process"
import * as vscode from "vscode"
import { logInfo, logWarn, logError } from "../log.js"

// The OpenCode SDK is ESM-only. Since this extension is bundled as CJS,
// we use dynamic imports at runtime.

/** Default idle TTL in milliseconds (10 minutes). */
const DEFAULT_IDLE_TTL_MS = 10 * 60 * 1000

/** How often we check whether the server has been idle past TTL. */
const IDLE_CHECK_INTERVAL_MS = 30 * 1000

/** Timeout for `opencode --version` check in ms. */
const VERSION_CHECK_TIMEOUT_MS = 5_000

/** Default port for `opencode serve`. */
const DEFAULT_PORT = 13749

/**
 * Options for `runCli()` that support streaming stdout/stderr and cancellation.
 */
export interface RunCliOptions {
  /** Extra environment variables merged into the spawn env. */
  env?: Record<string, string>
  /** VS Code CancellationToken — when cancelled, the spawned process is killed. */
  cancellation?: vscode.CancellationToken
  /** Callback invoked for each stdout chunk. */
  onStdout?: (data: string) => void
  /** Callback invoked for each stderr chunk. */
  onStderr?: (data: string) => void
}

// ---------------------------------------------------------------------------
// Guided UX instruction block
// Spec: docs/walkthrough-extension/editor-guidance-ux.md#L43
//
// Appended to user prompts so OpenCode generates richer walkthrough JSON
// with navigation targets, summaries, focus hints, and substeps.
// These fields are optional — the extension degrades gracefully when absent.
// ---------------------------------------------------------------------------

const GUIDED_UX_INSTRUCTION_BLOCK = `\
## Additional Output Fields (Optional, Best-Effort)

When generating the walkthrough JSON, please include the following optional
fields where you can determine them with confidence. The extension will
degrade gracefully if any are missing.

### nodes[].targets
An array of navigation targets for each node. Each target has:
- \`type\`: "definition" | "callsite" | "related"
- \`file\`: repo-relative file path
- \`range\`: { start: { line, character }, end: { line, character } } (0-based)
- For "definition": optional \`symbol\` (name, kind, containerName)
- For "callsite": optional \`edgeId\` and \`textSnippet\`
- For "related": required \`reason\` string

### nodes[].summaryMd
A 1-3 line Markdown summary of the node, suitable for hover display.

### steps[].focus
Focus configuration for each step:
- \`primaryNodeId\`: the node to focus when the step becomes active
- \`mode\` (optional): "definition" | "callsite" | "both"

### steps[].substeps
Optional array for granular within-step navigation:
- \`title\` (optional): display title
- \`nodeId\`: node to navigate to
- \`preferTargetType\` (optional): "definition" | "callsite"

### edges[].id
A stable string ID for each edge, enabling precise callsite-to-edge linking.`

// ---------------------------------------------------------------------------
// Walkthrough schema requirements
// Spec: docs/walkthrough-extension/walkthrough-format.md#L20
// ---------------------------------------------------------------------------

const WALKTHROUGH_SCHEMA_REQUIREMENTS_BLOCK = `\
## Walkthrough JSON Schema Requirements (Must Follow)

You must write a walkthrough JSON document that validates against the CrumbPath
walkthrough schema (version "1").

Required top-level fields:
- version: string (must be "1")
- createdAt: ISO timestamp string (use current time)
- createdBy: { tool: string, model?: string, extensionVersion?: string }
- prompt: string (the user's request)
- nodes: array of nodes (>= 1)
- edges: array of edges (can be empty)
- steps: array of steps (>= 1)

Node requirements (each entry in nodes[]):
- id: string (stable within this JSON)
- kind: one of: "component" | "route" | "handler" | "function" | "query" | "table" | "job" | "topic"
- label: string
- file: repo-relative path (string, recommended when known)
- range: { start: { line, character }, end: { line, character } } (0-based, end exclusive; recommended when known)
- symbol: { name, kind?, containerName? } (recommended when you can identify the symbol)

Edge requirements (each entry in edges[]):
- from: node id
- to: node id
- type: one of:
  "calls" | "renders" | "handles" | "queries" | "writes" |
  "publishes" | "subscribes" | "redirects" | "validates" | "maps"

Step requirements (each entry in steps[]):
- id: string
- title: string
- nodeIds: string[] (node ids involved in the step)
- narrationMd: string (Markdown)

Minimal valid example (you may add optional fields like targets/summaryMd/focus/substeps):

{
  "version": "1",
  "createdAt": "2026-01-01T00:00:00Z",
  "createdBy": { "tool": "opencode" },
  "prompt": "<user prompt>",
  "nodes": [
    {
      "id": "n1",
      "kind": "function",
      "label": "<label>",
      "file": "path/to/file.ts"
    }
  ],
  "edges": [],
  "steps": [
    {
      "id": "s1",
      "title": "<step title>",
      "nodeIds": ["n1"],
      "narrationMd": "<markdown>"
    }
  ]
}
`

// ---------------------------------------------------------------------------
// Walkthrough quality bar
//
// The schema is intentionally flexible (many fields are optional). The quality
// bar below nudges the model toward accurate, navigable artifacts and away
// from hallucinated paths/ranges.
// ---------------------------------------------------------------------------

const WALKTHROUGH_QUALITY_BAR_BLOCK = `\
## Quality Bar (Must Follow)

- Ground everything in the repo you can read. Do not invent file paths, symbols, commands, or behavior.
- Only include a repo-relative file path in \
  - nodes[].file
  - nodes[].targets[].file
  - edges[].evidence.callsite.file
  if you have verified the file exists in the workspace.
- Ranges are 0-based and end-exclusive (VS Code API compatible).
- Navigation matters: for each node, try hard to include at least one \
  *precise* navigable range (preferred order):
  1) nodes[].targets[] (type="definition") with an exact range
  2) nodes[].range with an exact range
  If you cannot determine an exact range after searching/reading the repo, omit \
  the range rather than guessing, but still include nodes[].symbol.name.
- Prefer 6-12 nodes that directly answer the user's request.
- Each step narration should be specific and operational:
  - describe what the code actually does
  - mention the concrete functions/classes/files involved
  - include 2-4 optional checkpoints (verifiable statements) when helpful.
`

/** Describes requested guided-UX schema fields for diagnostics. */
export interface WalkthroughRequestOptions {
  guidedUxFields: {
    nodeTargets: boolean
    nodeSummaryMd: boolean
    stepFocus: boolean
    stepSubsteps: boolean
    edgeId: boolean
  }
}

export interface OpenCodeStatus {
  available: boolean
  version: string | undefined
  availabilityError: string | undefined
  serverRunning: boolean
  serverPid: number | undefined
  lastUsed: number | undefined
  idleTtlMs: number
  mode: "server" | "cli" | "none"
}

export interface SpawnFn {
  (command: string, args: string[], options?: object): ChildProcess
}

export interface ExecFileFn {
  (
    command: string,
    args: string[],
    options: object,
    callback: (error: Error | null, stdout: string, stderr: string) => void,
  ): void
}

/**
 * OpenCodeBridge manages the lifecycle of the user-installed `opencode` binary.
 *
 * - Checks availability via `opencode --version`
 * - Lazily starts `opencode serve` when walkthrough commands need it
 * - Tracks idle time and stops the server after TTL
 * - Falls back to CLI mode (`opencode run ...`) if server start fails
 */
export class OpenCodeBridge implements vscode.Disposable {
  // --- state -----------------------------------------------------------------
  private _available = false
  private _version: string | undefined
  private _availabilityError: string | undefined
  private _serverProcess: ChildProcess | undefined
  private _serverPid: number | undefined
  private _lastUsed: number | undefined
  private _mode: "server" | "cli" | "none" = "none"
  private _idleTtlMs: number
  private _idleTimer: ReturnType<typeof setInterval> | undefined
  private _port: number
  private _serverReady = false
  private _serverStartPromise: Promise<void> | undefined
  private _disposed = false

  // --- injectable deps (for testing) -----------------------------------------
  private _spawnFn: SpawnFn
  private _execFileFn: ExecFileFn

  /** Bundled OpenCode config directory (set via constructor). */
  private _configDir: string | undefined

  constructor(opts?: {
    idleTtlMs?: number
    port?: number
    spawnFn?: SpawnFn
    execFileFn?: ExecFileFn
    /** Absolute path to the bundled OpenCode config directory. */
    configDir?: string
  }) {
    this._idleTtlMs = opts?.idleTtlMs ?? DEFAULT_IDLE_TTL_MS
    this._port = opts?.port ?? DEFAULT_PORT
    this._spawnFn = opts?.spawnFn ?? spawn
    this._execFileFn = opts?.execFileFn ?? (execFile as unknown as ExecFileFn)
    this._configDir = opts?.configDir
  }

  /** The configured OpenCode config directory, if any. */
  get configDir(): string | undefined {
    return this._configDir
  }

  // --- public API ------------------------------------------------------------

  /** Quick check: does `opencode --version` succeed? */
  async checkAvailable(): Promise<boolean> {
    try {
      const version = await this._execVersion()
      this._available = true
      this._version = version
      this._availabilityError = undefined
      logInfo(`opencode available: ${version}`)
      return true
    } catch (err) {
      this._available = false
      this._version = undefined
      const msg = err instanceof Error ? err.message : String(err)
      this._availabilityError = msg
      logWarn(`opencode not available: ${msg}`)
      return false
    }
  }

  /**
   * Ensure the `opencode serve` process is running.
   * Starts it lazily on first call; reuses across subsequent calls.
   * If start fails, switches to CLI fallback mode.
   */
  async ensureServer(): Promise<boolean> {
    if (this._disposed) return false

    // Already running
    if (this._serverReady && this._serverProcess && !this._serverProcess.killed) {
      this._touch()
      return true
    }

    // If there's already a start in flight, wait for it
    if (this._serverStartPromise) {
      await this._serverStartPromise
      return this._serverReady
    }

    this._serverStartPromise = this._startServer()
    try {
      await this._serverStartPromise
    } finally {
      this._serverStartPromise = undefined
    }

    return this._serverReady
  }

  /**
   * Info used for diagnostics/logging about server routing.
   * The OpenCode server uses this directory value to route requests.
   */
  getClientInfo(directory: string): {
    baseUrl: string
    directory: string
    headers: Record<string, string>
  } {
    this._touch()
    return {
      baseUrl: `http://127.0.0.1:${this._port}`,
      directory,
      headers: { "x-opencode-directory": directory },
    }
  }

  /**
   * Create an OpenCode SDK client for the given workspace directory.
   *
   * Spec: docs/walkthrough-extension/opencode-integration.md#L27
   */
  async getSdkClient(directory: string): Promise<unknown> {
    this._touch()

    // Note: this project emits CJS (`dist/extension.js`). The SDK is ESM-only,
    // so we must use dynamic import.
    const { createOpencodeClient } = await import("@opencode-ai/sdk/v2/client")
    return createOpencodeClient({
      baseUrl: `http://127.0.0.1:${this._port}`,
      directory,
    })
  }

  /**
   * CLI fallback: spawn `opencode` with arbitrary args, cwd set to `directory`.
   * Returns { stdout, stderr, exitCode }.
   *
   * Automatically sets `OPENCODE_CONFIG_DIR` in the spawn environment when
   * a config directory was provided to the constructor.
   *
   * @param directory - Working directory for the spawned process.
   * @param args - Arguments to pass to `opencode`.
   * @param opts - Optional streaming callbacks, cancellation token, and extra env.
   */
  async runCli(
    directory: string,
    args: string[],
    opts?: RunCliOptions,
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      const errChunks: Buffer[] = []

      // Build spawn environment: inherit process env, add config dir, merge extras
      const spawnEnv: Record<string, string | undefined> = {
        ...process.env,
        ...(this._configDir ? { OPENCODE_CONFIG_DIR: this._configDir } : {}),
        ...(opts?.env ?? {}),
      }

      const proc = this._spawnFn("opencode", args, {
        cwd: directory,
        stdio: ["ignore", "pipe", "pipe"],
        env: spawnEnv,
      })

      // Wire cancellation: kill the process when the token fires
      let cancelDisposable: vscode.Disposable | undefined
      if (opts?.cancellation) {
        if (opts.cancellation.isCancellationRequested) {
          proc.kill?.("SIGTERM")
        }
        cancelDisposable = opts.cancellation.onCancellationRequested(() => {
          proc.kill?.("SIGTERM")
        })
      }

      proc.stdout?.on("data", (d: Buffer) => {
        chunks.push(d)
        opts?.onStdout?.(d.toString("utf-8"))
      })
      proc.stderr?.on("data", (d: Buffer) => {
        errChunks.push(d)
        opts?.onStderr?.(d.toString("utf-8"))
      })

      proc.on("error", (err) => {
        cancelDisposable?.dispose()
        reject(err)
      })
      proc.on("close", (code) => {
        cancelDisposable?.dispose()
        resolve({
          stdout: Buffer.concat(chunks).toString("utf-8"),
          stderr: Buffer.concat(errChunks).toString("utf-8"),
          exitCode: code ?? 1,
        })
      })
    })
  }

  /**
   * Build the full prompt sent to OpenCode for walkthrough generation.
   *
   * Appends a structured instruction block requesting optional guided-UX
   * fields (targets, summaryMd, focus, substeps, edge IDs) when supported.
   * These fields are best-effort: the extension degrades gracefully when
   * they are absent.
   *
   * Spec: docs/walkthrough-extension/editor-guidance-ux.md#L43
   */
  buildWalkthroughPrompt(userPrompt: string): string {
    return `${userPrompt}\n\n${WALKTHROUGH_SCHEMA_REQUIREMENTS_BLOCK}\n\n${GUIDED_UX_INSTRUCTION_BLOCK}\n\n${WALKTHROUGH_QUALITY_BAR_BLOCK}`
  }

  /**
   * Build the request options object describing the schema expectation for
   * guided-UX fields. Useful for logging and diagnostics.
   */
  buildWalkthroughRequestOptions(): WalkthroughRequestOptions {
    return {
      guidedUxFields: {
        nodeTargets: true,
        nodeSummaryMd: true,
        stepFocus: true,
        stepSubsteps: true,
        edgeId: true,
      },
    }
  }

  /**
   * Generate a short walkthrough title from the user's prompt using the
   * OpenCode "small model" (the same lightweight model used for session
   * title generation inside OpenCode itself).
   *
   * Flow:
   *   1. Fetch the OpenCode config via `client.config.get()` to discover
   *      the configured `small_model` (falls back to default `model`).
   *   2. Create a throwaway session and send a single prompt asking the
   *      small model to return a concise title.
   *   3. Parse the title from the response text.
   *
   * Returns `undefined` when the server is unavailable or the LLM call fails
   * (callers should fall back to a deterministic default).
   */
  async generateTitle(
    directory: string,
    userPrompt: string,
  ): Promise<string | undefined> {
    if (!this._serverReady || this._disposed) return undefined

    try {
      const client = await this.getSdkClient(directory) as {
        config: { get: (params?: unknown, options?: unknown) => Promise<unknown> }
        session: {
          create: (params?: unknown, options?: unknown) => Promise<unknown>
          prompt: (params: unknown, options?: unknown) => Promise<unknown>
          delete: (params: unknown, options?: unknown) => Promise<unknown>
        }
      }

      // --- Discover the small model from OpenCode config ---
      // Mirrors how OpenCode itself picks a model for title generation.
      let smallModel: { providerID: string; modelID: string } | undefined
      try {
        const cfgResult = await client.config.get({ directory })
        const cfgData = this._unwrapSdkData(cfgResult) as {
          small_model?: string
          model?: string
        }
        const modelStr = cfgData?.small_model || cfgData?.model
        if (modelStr) {
          const idx = modelStr.indexOf("/")
          if (idx > 0 && idx < modelStr.length - 1) {
            smallModel = {
              providerID: modelStr.slice(0, idx),
              modelID: modelStr.slice(idx + 1),
            }
          }
        }
        logInfo(`generateTitle: resolved model — ${modelStr ?? "(default)"}`)
      } catch (err) {
        logWarn(`generateTitle: config.get failed — ${err instanceof Error ? err.message : String(err)}`)
        // Continue without explicit model; OpenCode will use its default.
      }

      // --- Create a lightweight session for title generation ---
      const created = this._unwrapSdkData(
        await client.session.create({ directory, title: "title-gen" }),
      ) as { id?: string }

      const sessionID = created?.id
      if (!sessionID) return undefined

      try {
        // --- Prompt the small model for a concise title ---
        const titlePrompt =
          `Generate a short, descriptive title (3-6 words) for a code walkthrough about the following topic. ` +
          `Respond with ONLY the title text, nothing else. No quotes, no punctuation at the end, no explanation.\n\n` +
          `Topic: ${userPrompt}`

        await client.session.prompt({
          sessionID,
          directory,
          ...(smallModel ? { model: smallModel } : {}),
          format: { type: "text" },
          parts: [{ type: "text", text: titlePrompt }],
        })

        // The prompt response is streamed; read the session messages to get
        // the assistant's reply.
        // Use dynamic import for the SDK since it's ESM-only.
        const { createOpencodeClient } = await import("@opencode-ai/sdk/v2/client")
        const freshClient = createOpencodeClient({ baseUrl: `http://127.0.0.1:${this._port}`, directory }) as {
          session: {
            messages: (params: unknown, options?: unknown) => Promise<unknown>
            delete: (params: unknown, options?: unknown) => Promise<unknown>
          }
        }

        const messagesResult = this._unwrapSdkData(
          await freshClient.session.messages({ sessionID, directory, limit: 5 }),
        ) as Array<{
          role: string
          id: string
        }> | undefined

        if (!messagesResult) return undefined

        // Find the assistant message and extract text parts
        const assistantMsg = messagesResult.find((m) => m.role === "assistant")
        if (!assistantMsg) return undefined

        // The message may have parts embedded or we need to get them from
        // the parts endpoint. For the SDK v2, messages include part data
        // in the response. Check for a text content field.
        const msgAny = assistantMsg as Record<string, unknown>
        let titleText: string | undefined

        // Try to get text from parts if they exist on the message
        if (Array.isArray(msgAny.parts)) {
          for (const part of msgAny.parts as Array<{ type: string; text?: string }>) {
            if (part.type === "text" && part.text) {
              titleText = part.text.trim()
              break
            }
          }
        }

        // Fallback: look at content field
        if (!titleText && typeof msgAny.content === "string") {
          titleText = (msgAny.content as string).trim()
        }

        // Clean up: delete the temporary session (best-effort)
        try {
          await freshClient.session.delete({ sessionID, directory })
        } catch {
          // Ignore cleanup errors
        }

        if (!titleText) return undefined

        // Clean up the title: remove quotes, trailing punctuation
        titleText = titleText
          .replace(/^["'`]+|["'`]+$/g, "")
          .replace(/[.!?]+$/, "")
          .trim()

        logInfo(`generateTitle: AI generated title — "${titleText}"`)
        return titleText || undefined
      } catch (promptErr) {
        // Best-effort cleanup of the session
        try {
          await client.session.delete({ sessionID, directory })
        } catch {
          // Ignore
        }
        throw promptErr
      }
    } catch (err) {
      logWarn(`generateTitle: failed — ${err instanceof Error ? err.message : String(err)}`)
      return undefined
    }
  }

  /** Unwrap SDK response data (shared helper for generateTitle). */
  private _unwrapSdkData(result: unknown): unknown {
    if (!result || typeof result !== "object") return undefined
    if ("error" in result && (result as { error?: unknown }).error) return undefined
    if ("data" in result) return (result as { data?: unknown }).data
    return undefined
  }

  /** Current status snapshot (used by Doctor command). */
  getStatus(): OpenCodeStatus {
    return {
      available: this._available,
      version: this._version,
      availabilityError: this._availabilityError,
      serverRunning: this._serverReady && !!this._serverProcess && !this._serverProcess.killed,
      serverPid: this._serverPid,
      lastUsed: this._lastUsed,
      idleTtlMs: this._idleTtlMs,
      mode: this._mode,
    }
  }

  /** The configured port for `opencode serve`. */
  get port(): number {
    return this._port
  }

  /** Stop the server and clean up timers. */
  dispose(): void {
    this._disposed = true
    this._stopServer()
    if (this._idleTimer) {
      clearInterval(this._idleTimer)
      this._idleTimer = undefined
    }
  }

  // --- private ---------------------------------------------------------------

  /** Run `opencode --version` and return trimmed stdout. */
  private _execVersion(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      this._execFileFn(
        "opencode",
        ["--version"],
        { timeout: VERSION_CHECK_TIMEOUT_MS },
        (error, stdout, _stderr) => {
          if (error) return reject(error)
          resolve(stdout.trim())
        },
      )
    })
  }

  /** Spawn `opencode serve` and wait until it's ready (or timeout). */
  private async _startServer(): Promise<void> {
    logInfo(`Starting opencode serve on port ${this._port}...`)

    try {
      // Build spawn environment: inherit process env, add config dir
      const spawnEnv: Record<string, string | undefined> = {
        ...process.env,
        ...(this._configDir ? { OPENCODE_CONFIG_DIR: this._configDir } : {}),
      }

      const proc = this._spawnFn(
        "opencode",
        ["serve", "--port", String(this._port)],
        { stdio: ["ignore", "pipe", "pipe"], env: spawnEnv },
      )

      this._serverProcess = proc
      this._serverPid = proc.pid

      // Wait for the server to signal readiness (look for "listening" in stdout/stderr)
      // or a reasonable timeout.
      await this._waitForReady(proc)

      this._serverReady = true
      this._mode = "server"
      this._touch()
      this._startIdleTimer()

      logInfo(`opencode serve started (pid=${proc.pid})`)

      // Handle unexpected exit
      proc.on("close", (code) => {
        if (!this._disposed) {
          logWarn(`opencode serve exited unexpectedly (code=${code})`)
          this._serverReady = false
          this._serverProcess = undefined
          this._serverPid = undefined
        }
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logError(`Failed to start opencode serve: ${msg}`)
      logInfo("Falling back to CLI mode")
      this._serverReady = false
      this._serverProcess = undefined
      this._serverPid = undefined
      this._mode = "cli"
    }
  }

  /** Wait for the server process to be ready or timeout after 15s. */
  private _waitForReady(proc: ChildProcess): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        // Even if we didn't see "listening", if the process is alive we assume ready
        if (!proc.killed && proc.exitCode === null) {
          resolve()
        } else {
          reject(new Error("opencode serve failed to start within timeout"))
        }
      }, 15_000)

      const onData = (data: Buffer) => {
        const text = data.toString("utf-8")
        if (/listen/i.test(text) || /ready/i.test(text) || /started/i.test(text)) {
          clearTimeout(timeout)
          proc.stdout?.removeListener("data", onData)
          proc.stderr?.removeListener("data", onDataErr)
          resolve()
        }
      }

      const onDataErr = (data: Buffer) => {
        const text = data.toString("utf-8")
        if (/listen/i.test(text) || /ready/i.test(text) || /started/i.test(text)) {
          clearTimeout(timeout)
          proc.stdout?.removeListener("data", onData)
          proc.stderr?.removeListener("data", onDataErr)
          resolve()
        }
      }

      proc.stdout?.on("data", onData)
      proc.stderr?.on("data", onDataErr)

      proc.on("error", (err) => {
        clearTimeout(timeout)
        reject(err)
      })

      proc.on("close", (code) => {
        clearTimeout(timeout)
        reject(new Error(`opencode serve exited with code ${code}`))
      })
    })
  }

  /** Update the last-used timestamp (resets idle timer). */
  private _touch(): void {
    this._lastUsed = Date.now()
  }

  /** Start the periodic idle check. */
  private _startIdleTimer(): void {
    if (this._idleTimer) return

    this._idleTimer = setInterval(() => {
      if (!this._lastUsed) return
      const elapsed = Date.now() - this._lastUsed
      if (elapsed >= this._idleTtlMs) {
        logInfo(`opencode serve idle for ${Math.round(elapsed / 1000)}s — stopping`)
        this._stopServer()
      }
    }, IDLE_CHECK_INTERVAL_MS)
  }

  /** Kill the server process and reset state. */
  private _stopServer(): void {
    if (this._serverProcess && !this._serverProcess.killed) {
      logInfo(`Stopping opencode serve (pid=${this._serverPid})`)
      this._serverProcess.kill("SIGTERM")
    }
    this._serverReady = false
    this._serverProcess = undefined
    this._serverPid = undefined

    if (this._idleTimer) {
      clearInterval(this._idleTimer)
      this._idleTimer = undefined
    }
  }
}
