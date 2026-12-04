---
name: Implement and review
description: Implement a feature, then have the changes reviewed and fixed until only minor issues remain.
disable-model-invocation: true
---

When the user asks for a feature to be added to the codebase, implement it, then have a subagent (Opus 5.5, medium effort) review the changes.

The reviewer should check for:

- **UI/UX and accessibility:** Behavior that is unintuitive or hard to understand.
- **Readability:** Internal jargon that only makes sense with prior knowledge of the project (e.g. "Gate C", "Trigger Channel", "TAINTED"). Use plain, descriptive wording instead.
- **Completeness:** Settings that users should be able to change but can't.
- **Familiarity:** The UI should feel similar to popular AI apps such as Claude and ChatGPT. A familiar interface makes the project easier to adopt.

Fix the issues the reviewer finds, then review again. Repeat until only nitpicks remain.
