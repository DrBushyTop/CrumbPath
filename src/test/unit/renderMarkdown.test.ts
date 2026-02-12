// ---------------------------------------------------------------------------
// Unit tests: renderMarkdown – safe markdown → HTML conversion.
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest"
import { renderMarkdown } from "../../webview/renderMarkdown.js"

describe("renderMarkdown", () => {
  it("renders inline code", () => {
    const html = renderMarkdown("The `greet` function")
    expect(html).toContain("<code>greet</code>")
  })

  it("renders paragraphs", () => {
    const html = renderMarkdown("First paragraph.\n\nSecond paragraph.")
    expect(html).toContain("<p>First paragraph.</p>")
    expect(html).toContain("<p>Second paragraph.</p>")
  })

  it("renders bold and italic", () => {
    const html = renderMarkdown("**bold** and *italic*")
    expect(html).toContain("<strong>bold</strong>")
    expect(html).toContain("<em>italic</em>")
  })

  it("renders code blocks", () => {
    const html = renderMarkdown("```\nconst x = 1\n```")
    expect(html).toContain("<pre>")
    expect(html).toContain("<code>")
    expect(html).toContain("const x = 1")
  })

  it("renders links", () => {
    const html = renderMarkdown("[link](https://example.com)")
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain("link")
  })

  it("does NOT pass through raw HTML", () => {
    const html = renderMarkdown('<script>alert("xss")</script>')
    // Should escape the HTML, not render it as a real script tag
    expect(html).not.toContain("<script>")
    expect(html).toContain("&lt;script&gt;")
  })

  it("renders unordered lists", () => {
    const html = renderMarkdown("- item 1\n- item 2")
    expect(html).toContain("<ul>")
    expect(html).toContain("<li>item 1</li>")
    expect(html).toContain("<li>item 2</li>")
  })

  it("auto-links URLs", () => {
    const html = renderMarkdown("Visit https://example.com for more info.")
    expect(html).toContain('href="https://example.com"')
  })

  it("handles empty string", () => {
    const html = renderMarkdown("")
    expect(html).toBe("")
  })
})
