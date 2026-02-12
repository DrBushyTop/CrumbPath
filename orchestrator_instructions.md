## Orchestrator Instructions

These instructions are for the orchestrator agent coordinating the work.

- Tooling & verification
  - Use `bun` for all installs, builds and tests.

- Workflow & delegation
  - The orchestrator is responsible for verifying each change end-to-end (tests, manual checks via Chrome MCP, quick code review).
  - The orchestrator should not write application code directly.
    - Delegate implementation work to `subagents/code/coder-agent`.
  - For each implementation task, instruct the coder subagent to:
    - Study the relevant specifications (you provide the file, lines, etc.). Also provide some overall context what we are doing.
    - If opencode related changes are needed, the opencode source code can be found in `opencode-repo` for reference. It is not part of the implementation otherwise
    - First use `subagents/research/codebase-locator` and `subagents/research/codebase-analyzer` to find entry points and understand patterns.
    - If the work is UI related, use their frontend design skill
    - Only then implement changes.
    - Verify changes, if needed you can use /Users/pasi/Code/Omat/PainTracker as the repo/folder to run extension tests against

- Tasklist maintenance
  - Every task in the tasklist is a checklist item (`- [ ]`).
  - For each task the orchestrator completes, they must:
    - Update the tasklist by checking off the corresponding item (`- [x]`).
    - Optionally record a short note or the commit hash next to the checked item.
  - Updating the tasklist is part of the task and should be included in the same commit as the implementation or an immediate follow-up commit.

- Commits & granularity
  - After each task is implemented and verified, the orchestrator must create a separate git commit for that task.
  - Do not batch multiple tasks into a single commit unless a task explicitly says it depends on another and they cannot be separated.
  - Commit messages should mention the task id
  - DO NOT REVERT any unrelated code changes
