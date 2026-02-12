import * as vscode from "vscode"

/** Shared output channel name */
const CHANNEL_NAME = "CrumbPath"

/** Singleton output channel — created lazily on first use */
let channel: vscode.OutputChannel | undefined

/**
 * Initialise the output channel.
 * Call once from `activate()` so the channel is available early.
 * Returns the raw OutputChannel so it can be added to subscriptions for disposal.
 */
export function initLogChannel(): vscode.OutputChannel {
  if (!channel) {
    channel = vscode.window.createOutputChannel(CHANNEL_NAME)
  }
  return channel
}

/** Log an informational message with a timestamp prefix. */
export function logInfo(message: string): void {
  channel?.appendLine(`[INFO  ${timestamp()}] ${message}`)
}

/** Log a warning message with a timestamp prefix. */
export function logWarn(message: string): void {
  channel?.appendLine(`[WARN  ${timestamp()}] ${message}`)
}

/** Log an error message with a timestamp prefix. */
export function logError(message: string): void {
  channel?.appendLine(`[ERROR ${timestamp()}] ${message}`)
}

/** ISO-style timestamp without the date portion (HH:MM:SS.mmm). */
function timestamp(): string {
  return new Date().toISOString().slice(11, 23)
}
