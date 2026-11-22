# Next Issue Priority

**Review date:** 2026-11-22
**Repository:** `elonmuskite-sudo/welcome-hub`
**Branch:** `main`
**Scope:** repository state, automated tests, production build, live read-only verification, responsive browser audit, and existing project backlog

## Executive Summary

The project is healthy at the automated baseline:

- Complete Node suite: **327 passed, 0 failed**
- Production build: **passed**
- Live read-only verification: **16 passed, 0 skipped**
- Responsive audit: Chromium 72/72, Chrome 72/72, Edge 72/72; Firefox and WebKit skipped because browser executables are not installed
- Project-rule lint: **all four rules pass**
- ESLint: **0 errors, 18 React/Fast Refresh or Hook warnings**

The highest-priority unresolved work is live user-flow verification. The rest is technical-debt reduction and two browser-quality items that can be completed independently.

Existing issue tracking evidence includes `docs/fix-assessment-report.md`, `PROJECT_SUMMARY.md`, and the project master prompt. The GitHub issue API could not resolve `elonmuskite-sudo/welcome-hub` during this review, so this document does not treat GitHub as an available source of issue labels or assignments.

## Priority Ranking

### 1. Complete live authentication and verification journeys

- **Severity:** High
- **Critical-path impact:** Registration, sign-in, password recovery, email-code delivery, session issuance, account deletion, identity verification, and real chat delivery remain only partially proven.
- **Problem:** The live verifier proves deployment reachability and configuration, but deliberately sends no email and performs no authenticated state-changing journey. Unit tests use mocks and therefore cannot prove Resend delivery, Supabase token minting, browser session persistence, or peer-to-peer chat behavior.
- **Recommended fix approach:**
  1. Use dedicated test accounts and enable cleanup so test state can be removed.
  2. Exercise registration, email-code send, wrong-code rejection, valid-code verification, sign-in, refresh/reload, sign-out, forgot-password, reset-password, and account deletion.
  3. Exercise identity verification in camera-enabled Chromium and Chrome mobile layouts.
  4. Test two signed-in accounts exchanging encrypted text and attachments.
  5. Record provider status codes and correlate Edge Function/Vercel logs without exposing secrets.
- **Implementation steps:**
  1. Create a repeatable live smoke script under `scripts/`.
  2. Require explicit opt-in and a dedicated test-recipient allowlist.
  3. Add assertions for account state, code expiry, single use, session refresh, and peer message delivery.
  4. Keep read-only `verify:live` behavior separate from state-changing smoke testing.
- **Testing requirements:**
  - A real mailbox and Resend sender
  - A live Supabase project with the current migrations applied
  - Two browser profiles/accounts
  - Camera permission and representative mobile/desktop devices
- **Verification criteria:**
  - Wrong codes return no session
  - Valid codes create one persistent session and cannot be reused
  - Expired codes fail closed
  - Password reset works once and invalidates the old session according to policy
  - Two-account chat and file transfer succeed and remain blocked for unauthorized readers

### 2. Validate the new face-detection change against real browser captures

- **Severity:** High
- **User-impact description:** Invalid or misleading selfie rejection blocks users from identity verification. Conversely, an overly permissive detector could reduce assurance quality.
- **Problem:** The face-detection implementation is new and has 18 unit/wiring tests plus the production build, but no real-camera or live-ID evidence is included. The detection cascade relaxes box confidence down to 0.15 while retaining landmark and descriptor stages.
- **Recommended fix approach:**
  1. Test well-lit, dim, backlit, blurry, flat, masked, sunglassed, and no-face captures.
  2. Verify instant and manual flows use the same detector outcome.
  3. Verify the result and score cannot be spoofed by changing browser-controlled code.
  4. Add server-side recording and thresholds appropriate for the current `match_score` policy.
- **Implementation steps:**
  1. Run a real-device browser matrix with camera permission.
  2. Compare strict-pass, relaxed-pass, rescue-pass, and re-lit outcomes.
  3. Add observed cases to `tests/faceDetection.test.mjs` only where deterministic fixtures are available.
  4. Add a live-assisted verification report, not a synthetic screenshot-only report.
- **Testing requirements:**
  - Android and iOS camera sessions
  - Desktop webcam fallback
  - Manual-review submission
  - Instant-tier gating
- **Verification criteria:**
  - Legitimate well-lit, dim, and backlit captures produce actionable outcomes
  - No-face, sunglasses, mask, and blurry captures do not pass incorrectly
  - Camera captures use at least 1280x720 when supported
  - Server state does not regress from browser-only presentation changes

### 3. Remove the remaining React lint debt and stale Hook dependency

- **Severity:** Medium
- **User-impact description:** Low immediately, but lint warnings allow real React state or refresh regressions to ship unnoticed.
- **Problem:** ESLint reports 18 warnings. The `SettingsContext` badge effect reads `settings[key]` but does not list `settings` in the dependency array. Fast Refresh also warns across several components that mix components with hooks/constants.
- **Recommended fix approach:**
  1. Change the badge effect to depend on `settings.badgeBlue` and `settings.badgeGold`, or compute named values before the effect.
  2. Move hooks and constants out of Fast Refresh component modules where practical.
  3. Preserve intentional mixed exports behind explicit lint boundaries only when separation would cause disproportionate churn.
- **Implementation steps:**
  1. Address the `SettingsContext` dependency first.
  2. Sort remaining warnings by file and remove only clear mixed-export and hook issues.
  3. Keep `npm run lint` in CI; the existing workflow already runs it.
- **Testing requirements:**
  - `npm run lint`
  - Settings persistence tests or a browser pass for badges, wallpaper, volume, and read receipts
  - Fast Refresh development-mode smoke test
- **Verification criteria:**
  - No Hook or React Refresh warnings attributable to the touched files
  - Badge CSS variables update without stale values
  - Settings continue to persist across reload

### 4. Reduce oversized production bundles

- **Severity:** Medium
- **User-impact description:** Slower initial load, especially on mobile networks, and increased memory use for users who never open the verification or emoji features.
- **Problem:** The production build passes but emits large chunks: face detection is about 1.315 MB, emoji picker about 506 KB, and the Supabase bundle is split at 214 KB. Build output reports chunks over the 1000 KB warning threshold.
- **Recommended fix approach:**
  1. Dynamically import face-api only from the verification route/action.
  2. Lazy-load emoji and sticker UI data when opened.
  3. Use route-based chunks and inspect actual gzip and compressed transfer sizes.
- **Implementation steps:**
  1. Establish baselines for total JS, first contentful paint, and verification-route load.
  2. Split the face-api dependency behind the verification dialog.
  3. Split emoji data and models where the existing UI supports lazy loading.
  4. Set a build chunk budget after measuring real bundles.
- **Testing requirements:**
  - `npm run build`
  - Throttled browser load
  - Verification route load
  - Emoji and sticker interaction
- **Verification criteria:**
  - Face-api code is absent from the initial app chunk
  - Initial route and core chat load below the agreed chunk budget
  - Build has no unreviewed >1000 KB warning for core route chunks
  - Lazy-loaded features work offline when cached or fail with a clear retry state

### 5. Reconcile project documentation and stale backlog

- **Severity:** Low to Medium
- **User-impact description:** Indirect. Incorrect status can send contributors into already-completed work or away from live blockers.
- **Problem:** `PROJECT_SUMMARY.md` is dated 2026-07-14 and describes fallback and feature status older than current migrations and live setup. `docs/fix-assessment-report.md` includes historical remediation claims and should not be mistaken for the live-state source of truth.
- **Recommended fix approach:**
  1. Update `PROJECT_SUMMARY.md` current status, experience areas, and next priorities against this review.
  2. Move superseded assessment findings into a dated archive section or mark the report historical.
  3. Keep only active blockers in roadmap/backlog documents.
- **Implementation steps:**
  1. Add a "Last reviewed" date and source links for live verification.
  2. List live-auth verification and live face-camera testing as active items.
  3. Remove stale reference to mock/localStorage-only behavior where the app is now Supabase-backed.
- **Testing requirements:**
  - Link and file-reference check
  - Rule lint and documentation review
- **Verification criteria:**
  - Project summary agrees with the current branch and scripts
  - Roadmap does not mark live-verified items as complete without evidence
  - Contributors can identify active critical-path work in one place

## Suggested Execution Order

1. Live authentication and encrypted chat smoke journeys.
2. Real-camera face-verification matrix.
3. Settings and lint cleanup.
4. Bundle splitting and performance budgets.
5. Project-status and backlog reconciliation.
