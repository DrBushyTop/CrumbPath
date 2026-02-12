// ---------------------------------------------------------------------------
// renderMarkdown – converts markdown narration to safe HTML.
//
// Uses markdown-it with HTML disabled for safety (no raw HTML passthrough).
// Runs in the extension host; the resulting HTML is injected into the webview.
//
// Pure function — no VS Code API dependency; fully unit-testable.
// ---------------------------------------------------------------------------

import MarkdownIt from "markdown-it"

/** Shared markdown-it instance configured for safe rendering. */
const md = new MarkdownIt({
  html: false, // Disable raw HTML in source — prevents XSS
  linkify: true, // Auto-link URLs
  typographer: false, // Keep output predictable
  breaks: false, // GFM-style line breaks off by default
})

/**
 * Render a markdown string to safe HTML.
 *
 * @param source - The markdown source text.
 * @returns Sanitised HTML string (no raw HTML from the source).
 */
export function renderMarkdown(source: string): string {
  return md.render(source)
}
