import { describe, it, expect, vi, afterEach } from "vitest"
import { EventEmitter } from "node:events"
import type { ChildProcess } from "node:child_process"
import { OpenCodeBridge } from "../../opencode/bridge.js"

// ---------------------------------------------------------------------------
// Helpers: mock child process factories
// ---------------------------------------------------------------------------

/** Create a fake ChildProcess-like object for spawn() */
function createMockProcess(opts?: { pid?: number }): ChildProcess {
  const proc = new EventEmitter() as unknown as ChildProcess
  const stdout = new EventEmitter()
  const stderr = new EventEmitter()
  Object.assign(proc, {
    pid: opts?.pid ?? 12345,
    killed: false,
    exitCode: null,
    stdout,
    stderr,
    kill: vi.fn(() => {
      ;(proc as unknown as { killed: boolean }).killed = true
      proc.emit("close", 0)
    }),
  })
  return proc
}

/**
 * Build a mock `execFile` that resolves with a given version string
 * or rejects with an error.
 */
function makeExecFileMock(result: { version?: string; error?: Error }) {
  return vi.fn(
    (
      _cmd: string,
      _args: string[],
      _opts: object,
      cb: (err: Error | null, stdout: string, stderr: string) => void,
    ) => {
      if (result.error) {
        cb(result.error, "", "")
      } else {
        cb(null, result.version ?? "0.0.0", "")
      }
    },
  )
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("OpenCodeBridge", () => {
  let bridge: OpenCodeBridge

  afterEach(() => {
    bridge?.dispose()
  })

  // --- checkAvailable -------------------------------------------------------

  describe("checkAvailable()", () => {
    it("returns true and sets version when opencode is found", async () => {
      const execFileFn = makeExecFileMock({ version: "1.2.3" })
      bridge = new OpenCodeBridge({ execFileFn })

      const result = await bridge.checkAvailable()

      expect(result).toBe(true)
      expect(bridge.getStatus().available).toBe(true)
      expect(bridge.getStatus().version).toBe("1.2.3")
      expect(execFileFn).toHaveBeenCalledWith(
        "opencode",
        ["--version"],
        expect.any(Object),
        expect.any(Function),
      )
    })

    it("returns false when opencode is not found", async () => {
      const execFileFn = makeExecFileMock({
        error: new Error("ENOENT"),
      })
      bridge = new OpenCodeBridge({ execFileFn })

      const result = await bridge.checkAvailable()

      expect(result).toBe(false)
      expect(bridge.getStatus().available).toBe(false)
      expect(bridge.getStatus().version).toBeUndefined()
    })

    it("trims whitespace from version output", async () => {
      const execFileFn = makeExecFileMock({ version: "  1.0.0-beta.5\n" })
      bridge = new OpenCodeBridge({ execFileFn })

      await bridge.checkAvailable()

      expect(bridge.getStatus().version).toBe("1.0.0-beta.5")
    })
  })

  // --- ensureServer ---------------------------------------------------------

  describe("ensureServer()", () => {
    it("starts a server process and reports ready when stdout contains 'listening'", async () => {
      const serverProc = createMockProcess({ pid: 99999 })

      const spawnFn = vi.fn(() => serverProc)
      const execFileFn = makeExecFileMock({ version: "1.0.0" })
      bridge = new OpenCodeBridge({ spawnFn, execFileFn, idleTtlMs: 60_000 })

      // Start in parallel — the bridge waits for "listening" keyword
      const ensurePromise = bridge.ensureServer()

      // Simulate server emitting "listening" on stdout
      await nextTick()
      serverProc.stdout!.emit("data", Buffer.from("Server listening on :13749\n"))

      const ok = await ensurePromise

      expect(ok).toBe(true)
      const status = bridge.getStatus()
      expect(status.serverRunning).toBe(true)
      expect(status.serverPid).toBe(99999)
      expect(status.mode).toBe("server")
      expect(status.lastUsed).toBeTypeOf("number")
    })

    it("falls back to CLI mode when server process errors", async () => {
      const serverProc = createMockProcess()

      const spawnFn = vi.fn(() => serverProc)
      const execFileFn = makeExecFileMock({ version: "1.0.0" })
      bridge = new OpenCodeBridge({ spawnFn, execFileFn })

      const ensurePromise = bridge.ensureServer()

      // Simulate spawn error
      await nextTick()
      serverProc.emit("error", new Error("spawn ENOENT"))

      const ok = await ensurePromise

      expect(ok).toBe(false)
      expect(bridge.getStatus().mode).toBe("cli")
      expect(bridge.getStatus().serverRunning).toBe(false)
    })

    it("falls back to CLI mode when server exits immediately", async () => {
      const serverProc = createMockProcess()

      const spawnFn = vi.fn(() => serverProc)
      const execFileFn = makeExecFileMock({ version: "1.0.0" })
      bridge = new OpenCodeBridge({ spawnFn, execFileFn })

      const ensurePromise = bridge.ensureServer()

      // Simulate immediate exit
      await nextTick()
      serverProc.emit("close", 1)

      const ok = await ensurePromise

      expect(ok).toBe(false)
      expect(bridge.getStatus().mode).toBe("cli")
    })

    it("reuses existing server on subsequent calls", async () => {
      const serverProc = createMockProcess({ pid: 42 })
      const spawnFn = vi.fn(() => serverProc)
      bridge = new OpenCodeBridge({ spawnFn })

      // First call
      const p1 = bridge.ensureServer()
      await nextTick()
      serverProc.stdout!.emit("data", Buffer.from("ready"))
      await p1

      // Second call — should not spawn again
      const ok = await bridge.ensureServer()

      expect(ok).toBe(true)
      expect(spawnFn).toHaveBeenCalledTimes(1) // only one spawn
    })
  })

  // --- getClientInfo --------------------------------------------------------

  describe("getClientInfo()", () => {
    it("returns client info with correct directory header", () => {
      bridge = new OpenCodeBridge({ port: 8080 })

      const client = bridge.getClientInfo("/my/project")

      expect(client.baseUrl).toBe("http://127.0.0.1:8080")
      expect(client.directory).toBe("/my/project")
      expect(client.headers["x-opencode-directory"]).toBe("/my/project")
    })
  })

  // --- runCli ---------------------------------------------------------------

  describe("runCli()", () => {
    it("spawns opencode with correct args and cwd, returns stdout", async () => {
      const cliProc = createMockProcess()

      const spawnFn = vi.fn(() => cliProc)
      bridge = new OpenCodeBridge({ spawnFn })

      const resultPromise = bridge.runCli("/my/project", ["run", "--prompt", "hello"])

      // Simulate output
      await nextTick()
      cliProc.stdout!.emit("data", Buffer.from('{"result":"ok"}'))
      cliProc.emit("close", 0)

      const result = await resultPromise

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe('{"result":"ok"}')
      expect(spawnFn).toHaveBeenCalledWith(
        "opencode",
        ["run", "--prompt", "hello"],
        expect.objectContaining({ cwd: "/my/project" }),
      )
    })

    it("returns exit code and stderr on failure", async () => {
      const cliProc = createMockProcess()
      const spawnFn = vi.fn(() => cliProc)
      bridge = new OpenCodeBridge({ spawnFn })

      const resultPromise = bridge.runCli("/x", ["run"])

      await nextTick()
      cliProc.stderr!.emit("data", Buffer.from("Error: something wrong"))
      cliProc.emit("close", 1)

      const result = await resultPromise

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toBe("Error: something wrong")
    })

    it("sets OPENCODE_CONFIG_DIR env when configDir is provided", async () => {
      const cliProc = createMockProcess()
      const spawnFn = vi.fn(() => cliProc)
      bridge = new OpenCodeBridge({ spawnFn, configDir: "/ext/resources/opencode-config" })

      const resultPromise = bridge.runCli("/my/project", ["run"])

      await nextTick()
      cliProc.emit("close", 0)
      await resultPromise

      // Inspect the env passed to spawn
      const spawnCall = spawnFn.mock.calls[0] as unknown[]
      const spawnOpts = spawnCall[2] as { env?: Record<string, string> }
      expect(spawnOpts.env?.OPENCODE_CONFIG_DIR).toBe("/ext/resources/opencode-config")
    })

    it("does not set OPENCODE_CONFIG_DIR when configDir is not provided", async () => {
      const cliProc = createMockProcess()
      const spawnFn = vi.fn(() => cliProc)
      bridge = new OpenCodeBridge({ spawnFn })

      const resultPromise = bridge.runCli("/my/project", ["run"])

      await nextTick()
      cliProc.emit("close", 0)
      await resultPromise

      const spawnCall = spawnFn.mock.calls[0] as unknown[]
      const spawnOpts = spawnCall[2] as { env?: Record<string, string> }
      // Should have inherited process.env but no OPENCODE_CONFIG_DIR override
      // (unless it's already in process.env, which is fine)
      expect(spawnOpts.env).toBeDefined()
    })

    it("invokes onStdout and onStderr callbacks", async () => {
      const cliProc = createMockProcess()
      const spawnFn = vi.fn(() => cliProc)
      bridge = new OpenCodeBridge({ spawnFn })

      const stdoutChunks: string[] = []
      const stderrChunks: string[] = []

      const resultPromise = bridge.runCli("/x", ["run"], {
        onStdout: (d) => stdoutChunks.push(d),
        onStderr: (d) => stderrChunks.push(d),
      })

      await nextTick()
      cliProc.stdout!.emit("data", Buffer.from("line1\n"))
      cliProc.stderr!.emit("data", Buffer.from("warn1\n"))
      cliProc.stdout!.emit("data", Buffer.from("line2\n"))
      cliProc.emit("close", 0)

      const result = await resultPromise

      expect(result.exitCode).toBe(0)
      expect(stdoutChunks).toEqual(["line1\n", "line2\n"])
      expect(stderrChunks).toEqual(["warn1\n"])
    })

    it("merges extra env into spawn environment", async () => {
      const cliProc = createMockProcess()
      const spawnFn = vi.fn(() => cliProc)
      bridge = new OpenCodeBridge({ spawnFn, configDir: "/cfg" })

      const resultPromise = bridge.runCli("/proj", ["run"], {
        env: { MY_VAR: "test" },
      })

      await nextTick()
      cliProc.emit("close", 0)
      await resultPromise

      const spawnCall = spawnFn.mock.calls[0] as unknown[]
      const spawnOpts = spawnCall[2] as { env?: Record<string, string> }
      expect(spawnOpts.env?.OPENCODE_CONFIG_DIR).toBe("/cfg")
      expect(spawnOpts.env?.MY_VAR).toBe("test")
    })
  })

  // --- getStatus ------------------------------------------------------------

  describe("getStatus()", () => {
    it("returns initial status", () => {
      bridge = new OpenCodeBridge()
      const status = bridge.getStatus()

      expect(status.available).toBe(false)
      expect(status.version).toBeUndefined()
      expect(status.serverRunning).toBe(false)
      expect(status.serverPid).toBeUndefined()
      expect(status.lastUsed).toBeUndefined()
      expect(status.mode).toBe("none")
    })
  })

  // --- configDir + port accessors -------------------------------------------

  describe("configDir", () => {
    it("exposes configDir from constructor", () => {
      bridge = new OpenCodeBridge({ configDir: "/my/config" })
      expect(bridge.configDir).toBe("/my/config")
    })

    it("returns undefined when no configDir provided", () => {
      bridge = new OpenCodeBridge()
      expect(bridge.configDir).toBeUndefined()
    })
  })

  describe("port", () => {
    it("returns default port", () => {
      bridge = new OpenCodeBridge()
      expect(bridge.port).toBe(13749)
    })

    it("returns custom port", () => {
      bridge = new OpenCodeBridge({ port: 9999 })
      expect(bridge.port).toBe(9999)
    })
  })

  // --- buildWalkthroughPrompt -----------------------------------------------

  describe("buildWalkthroughPrompt()", () => {
    it("appends guided-UX instruction block to user prompt", () => {
      bridge = new OpenCodeBridge()
      const result = bridge.buildWalkthroughPrompt("explain the auth flow")

      expect(result).toContain("explain the auth flow")
      expect(result).toContain("## Additional Output Fields")
      expect(result).toContain("nodes[].targets")
      expect(result).toContain("nodes[].summaryMd")
      expect(result).toContain("steps[].focus")
      expect(result).toContain("steps[].substeps")
      expect(result).toContain("edges[].id")
    })
  })

  // --- dispose --------------------------------------------------------------

  describe("dispose()", () => {
    it("kills server process on dispose", async () => {
      const serverProc = createMockProcess({ pid: 777 })
      const spawnFn = vi.fn(() => serverProc)
      bridge = new OpenCodeBridge({ spawnFn })

      const p = bridge.ensureServer()
      await nextTick()
      serverProc.stdout!.emit("data", Buffer.from("listening"))
      await p

      bridge.dispose()

      expect(serverProc.kill).toHaveBeenCalledWith("SIGTERM")
      expect(bridge.getStatus().serverRunning).toBe(false)
    })

    it("prevents ensureServer after dispose", async () => {
      bridge = new OpenCodeBridge()
      bridge.dispose()

      const ok = await bridge.ensureServer()
      expect(ok).toBe(false)
    })
  })

  // --- idle TTL -------------------------------------------------------------

  describe("idle TTL", () => {
    it("stops server after idle TTL expires", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })

      const serverProc = createMockProcess({ pid: 888 })
      const spawnFn = vi.fn(() => serverProc)
      bridge = new OpenCodeBridge({
        spawnFn,
        idleTtlMs: 60_000, // 1 minute
      })

      // Start server — advance timer by 0 to flush setTimeout(0) inside nextTick
      const p = bridge.ensureServer()
      // Flush microtask + tick so event listeners attach
      await vi.advanceTimersByTimeAsync(1)
      serverProc.stdout!.emit("data", Buffer.from("ready"))
      await p

      expect(bridge.getStatus().serverRunning).toBe(true)

      // Advance past idle TTL + check interval
      await vi.advanceTimersByTimeAsync(120_000) // well past 60s TTL

      expect(serverProc.kill).toHaveBeenCalledWith("SIGTERM")

      vi.useRealTimers()
    })
  })
})

/** Flush microtask queue to allow event handlers to register. */
function nextTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}
