# Greeter Module Walkthrough

- File: `src/test/fixtures/sample-workspace/src/greeter.ts`
- Functions:
  - `greet(name: string): string` — formats the input name and returns a greeting.
  - `formatName(name: string): string` — trims whitespace and capitalizes the first letter.
- Call relationship:
  - `greet` calls `formatName`.
- Outline
  - s1: Greet function overview
  - s2: FormatName helper
