import { type ChildProcess, spawn, execFile } from "node:child_process"
import * as vscode from "vscode"
import { logInfo, logWarn, logError } from "../log.js"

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
   * Returns a stub SDK client configured with `x-opencode-directory`.
   *
   * TODO: When `@opencode-ai/sdk` is added as a dependency, replace this
   * stub with `createOpencodeClient({ baseUrl, directory })`.
   */
  getClient(directory: string): {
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
    return `${userPrompt}\n\n${GUIDED_UX_INSTRUCTION_BLOCK}`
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
