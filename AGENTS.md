# Repository Instructions

This repository hosts the **hortus Console UI mockup** (`src/`) and the canonical **hortus system specification** (`SPEC.md`).

## Specification & Design History Policy

We treat Git commit history on `SPEC.md` as a chronological, append-only, searchable log of design rationale (analogous to hortus's DOF past logs) instead of maintaining separate ADR documents.

### 1. Editing `SPEC.md` (Writing Rule)

- **Single canonical file:** Edit `SPEC.md` in place. Do not create version-suffixed copies (e.g., `hortus_v10.x.md`).
- **Commit rationale on line 3+:** Every commit that modifies `SPEC.md` MUST follow the standard Git structure:
  - **Line 1:** Concise summary subject.
  - **Line 2:** Blank line.
  - **Line 3+:** Context/motivation for the change, key design decisions, and notable rejected alternatives or accepted trade-offs/residual risks.
- **Recommended Git trailers** at the bottom of the commit body (to aid cross-session search):
  - `Topics: <comma-separated keywords>` (e.g., `Topics: schedules, check-vm, revocation`)
  - `Rejected: <comma-separated rejected alternatives>` (e.g., `Rejected: shared-execution-vm, persistent-worker-vm`)
- **Commit promptly in-session:** Commit specification edits in the same session where the design discussion happened so the "why" is captured accurately.
- **Separate formatting from semantics:** Keep pure reformatting or structural reorganization in dedicated commits separate from specification changes.
- **Hook enforcement:** `.githooks/commit-msg` rejects commits touching `SPEC.md` that omit line 2 separation or a substantive rationale body (trailer-only bodies such as `Co-Authored-By:` alone are rejected). Hooks are configured automatically on `pnpm install` via `prepare`, or manually via `git config core.hooksPath .githooks`.

### 2. Reviewing Past Rationale (Reading Rule)

Do not rely on `git blame` alone when investigating why a specification rule exists—`git blame` cannot find deleted text or rejected alternatives. Use `pnpm spec:history` instead:

```bash
pnpm spec:history --list                # Full chronological timeline of spec changes
pnpm spec:history "<query>"             # Search commit rationale AND SPEC.md diffs (newest first)
pnpm spec:history --topic <topic>       # Filter by Topics: trailer
pnpm spec:history --rejected [query]    # Inspect rejected alternatives and why
pnpm spec:history --oldest "<query>"    # View matches oldest-first
pnpm spec:history --help                # All flags (--since, --until, --diff, --regex, etc.)
```

Treat past entries as historical context at the time they were written: newer commits supersede older ones when requirements or trade-offs change.

## Development Commands

```bash
pnpm dev           # Start Vite dev server
pnpm build         # TypeScript project build + Vite production bundle
pnpm typecheck     # Type-check without emitting
pnpm lint          # ESLint
pnpm format        # Prettier write (ignores *.md)
pnpm format:check  # Prettier check
pnpm spec:history  # Search SPEC.md design history
```
