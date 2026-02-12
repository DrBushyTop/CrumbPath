// ---------------------------------------------------------------------------
// Sample greeter module used by walkthrough fixture tests.
// The line numbers here match the ranges in .crumbpath/minimal.json.
// ---------------------------------------------------------------------------

export function greet(name: string): string {
  // Format the name before using it
  const formatted = formatName(name)
  return `Hello, ${formatted}!`
}

// Trims whitespace and capitalises the first letter.
export function formatName(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length === 0) return "World"
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}
