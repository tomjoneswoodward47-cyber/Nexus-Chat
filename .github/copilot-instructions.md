# Nexus Chat — Copilot / Agent Rules

## Scope & Workflow
- Work on **one scoped task at a time**. Do not refactor, reformat, or edit unrelated files.
- Before editing files on non-trivial changes, briefly state the root cause and the exact files you plan to touch.
- If a requirement, reference, or target file is ambiguous, ask a clarifying question before editing.
- Keep diffs minimal and reuse existing repository utilities (e.g., `callTrace.js`, `syncStatus.js`, `nexus:sync-error`).

## Production Integrity (No Mocks or Partial Fixes)
- **Never** add mock data, sample fallbacks, `// TODO` placeholders, or silent no-op stubs in production code paths.
- Never silently convert database/API failures into sample data or fake success states—always surface explicit loading, empty, and error states.
- Never swallow async errors with empty `.catch(() => {})` or empty `catch {}` blocks. Log failures via existing error/trace helpers and emit visible status events where appropriate.
- Do not leave unreachable `return null` placeholder components or unused data modules behind.

## React, Vite & TypeScript Conventions
- Keep React component files cleanly separated from exported constants/helpers to preserve Vite Fast Refresh (zero ESLint warnings).
- Use explicit error boundaries / guard states instead of silently falling back to no-op context actions.
- Do not introduce new npm dependencies unless explicitly requested.

## Required Verification Gate
Before declaring ANY task complete, you MUST run these commands and paste their terminal output:
1. `npx tsc --noEmit` (must exit `0` with no errors)
2. `npx eslint .` (must report `0 errors`)
3. `npm run build` (must succeed)

In your final summary, list the exact files changed/deleted, confirm no unrelated files were touched, and explicitly call out any warnings or follow-up items left unresolved.
