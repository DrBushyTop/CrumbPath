import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { OpenCodeBridge } from "../../opencode/bridge.js"
import * as vscode from "vscode"

// We import the real doctor module which uses the mocked vscode
import { runDoctor } from "../../opencode/doctor.js"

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

describe("runDoctor()", () => {
  let bridge: OpenCodeBridge
  let capturedLines: string[]
  let origCreateOutputChannel: typeof vscode.window.createOutputChannel

  beforeEach(() => {
    capturedLines = []
    // Monkey-patch createOutputChannel on the mocked vscode to capture lines
    origCreateOutputChannel = vscode.window.createOutputChannel
    const win = vscode.window as unknown as {
      createOutputChannel: typeof vscode.window.createOutputChannel
    }
    win.createOutputChannel = ((_: string) =>
      ({
        name: "CrumbPath Doctor (test)",
        append: () => {},
        appendLine: (line: string) => capturedLines.push(line),
        clear: () => {},
        replace: () => {},
        show: () => {},
        hide: () => {},
        dispose: () => {},
      }) as unknown as vscode.OutputChannel) as unknown as typeof vscode.window.createOutputChannel
  })

  afterEach(() => {
    bridge?.dispose()
    const win = vscode.window as unknown as {
      createOutputChannel: typeof vscode.window.createOutputChannel
    }
    win.createOutputChannel = origCreateOutputChannel
  })

  it("prints availability info when opencode is found", async () => {
    const execFileFn = makeExecFileMock({ version: "2.0.1" })
    bridge = new OpenCodeBridge({ execFileFn })

    await runDoctor(bridge)

    const output = capturedLines.join("\n")
    expect(output).toContain("opencode found")
    expect(output).toContain("2.0.1")
    expect(output).toContain("Doctor complete")
  })

  it("prints error info when opencode is not found", async () => {
    const execFileFn = makeExecFileMock({ error: new Error("ENOENT") })
    bridge = new OpenCodeBridge({ execFileFn })

    await runDoctor(bridge)

    const output = capturedLines.join("\n")
    expect(output).toContain("opencode NOT found")
    expect(output).toContain("opencode.ai")
  })

  it("reports server lifecycle status", async () => {
    const execFileFn = makeExecFileMock({ version: "1.0.0" })
    bridge = new OpenCodeBridge({ execFileFn })

    await runDoctor(bridge)

    const output = capturedLines.join("\n")
    expect(output).toContain("server lifecycle")
    expect(output).toContain("mode:")
    expect(output).toContain("running:")
    expect(output).toContain("pid:")
    expect(output).toContain("idleTtlMs:")
  })

  it("reports directory routing info when workspace is open", async () => {
    const execFileFn = makeExecFileMock({ version: "1.0.0" })
    bridge = new OpenCodeBridge({ execFileFn })

    // Set up mock workspace folders
    const ws = vscode.workspace as unknown as {
      workspaceFolders: vscode.WorkspaceFolder[] | undefined
    }
    const original = ws.workspaceFolders
    ws.workspaceFolders = [
      {
        uri: { fsPath: "/test/project" } as unknown as vscode.Uri,
        name: "project",
        index: 0,
      },
    ]

    try {
      await runDoctor(bridge)
    } finally {
      ws.workspaceFolders = original
    }

    const output = capturedLines.join("\n")
    expect(output).toContain("directory routing")
    expect(output).toContain("/test/project")
  })

  it("reports no workspace when none is open", async () => {
    const execFileFn = makeExecFileMock({ version: "1.0.0" })
    bridge = new OpenCodeBridge({ execFileFn })

    // Ensure no workspace folders
    const ws = vscode.workspace as unknown as {
      workspaceFolders: vscode.WorkspaceFolder[] | undefined
    }
    const original = ws.workspaceFolders
    ws.workspaceFolders = undefined

    try {
      await runDoctor(bridge)
    } finally {
      ws.workspaceFolders = original
    }

    const output = capturedLines.join("\n")
    expect(output).toContain("No workspace folder open")
  })
})
