---
name: update-spec
description: Update SPEC.md and iteratively review it with subagents until only nitpicks remain.
disable-model-invocation: true
---

Update `SPEC.md` for the requested change (if multiple options are open up front, draft and compare them first using the process below), then have a separate subagent inspect it for:

- **Gaps:** Missing edge cases, security or lifecycle holes, or contradictions.
- **Usability (priority):** Perfect security is impossible with LLMs; prioritize coding-agent usability. Accepting risks common to normal coding agents is a valid option.
- **Simplicity:** Avoid unnecessary complexity or unbounded ad-hoc rules.

For localized issues, fix `SPEC.md` directly. For fundamental design issues, have subagents independently draft competing candidate specs (without modifying the repository), have another subagent compare them on the same criteria to pick the winner, and apply it to `SPEC.md`.

Repeat until only nitpicks remain, then summarize the key design decisions (without committing).
