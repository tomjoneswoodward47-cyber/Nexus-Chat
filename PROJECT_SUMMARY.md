# Project: Nexus Chat

## Overview
Nexus Chat is a modern messaging and community experience built with React, Vite, Tailwind CSS, and a Supabase-ready persistence layer. The app now combines a polished landing experience, secure member authentication, a protected chat shell, and a private messaging hub.

## Current Status (2026-12-04)
- ✅ Reworked the app from a mock preview into a branded multi-page experience
- ✅ Added a public landing page with animated branding, theme switching, and stronger download CTA elements
- ✅ Implemented polished auth routes for login, registration, password recovery, and reset flows
- ✅ Added member-based signup and sign-in with a unique member number and password
- ✅ Wired authentication to a Supabase-backed member store with localStorage fallback
- ✅ Added chat-shell routing under /app and protected access for the main experience
- ✅ Added wallpaper customization and settings support in the chat experience
- ✅ Added voice-call and end-to-end-encryption scaffolding for future expansion
- ✅ Introduced a shared auth header experience across login, register, forgot-password, and reset-password pages
- ✅ Updated landing page and auth copy to emphasize privacy-first, end-to-end encrypted messaging
- ✅ Added a protected admin dashboard route under /admin with role-based access control
- ✅ Added premium-style incoming notification popups for chat activity with avatar previews and auto-dismiss timing
- ✅ Switched the landing download area from the old GitHub link to Android/iOS app download CTA buttons
- ✅ Updated Android download flow to use a hosted APK on Vercel for Android web users
- ✅ Removed legacy investment page and purged the /invest route from source
- ✅ Added brand-wiggle and brand-pulse animations for the logo
- ✅ Fixed conflicting brand-spin class in Header.jsx
- ✅ Unified theme management system: now using useTheme.js across the entire app
- ✅ Updated ChatSidebar and ChatLayout to use the unified theme system
- ✅ Added all requested font families (Poppins, Roboto, Open Sans, Courier New) to Tailwind config
- ✅ Applied font-poppins as the default body font
- ✅ Set up theme-aware color system in index.css
- ✅ Removed next.config.ts to prevent Vercel from misdetecting project as Next.js
- ✅ Added nexus-chat-tmp to gitignore
- ✅ Added "oily blue" gradient style to Nexus wording
- ✅ Added Corel Draw-style artistic text effects (bold weight, letter spacing, text shadow)
- ✅ Ensured all components use the unified theme system
- ✅ Supabase Auth uses native accounts plus 4-digit server-issued email codes for signup, sign-in, and recovery
- ✅ Real-time chat, encrypted text/file attachments, calls, feeds, moderation, and identity-review flows are implemented
- ✅ Identity verification includes device-side face detection, quality hints, confidence cascading, and live blink/movement liveness checks
- ✅ ESLint and project-rule validation pass with zero warnings
- ✅ Face detection and emoji assets are split into independently lazy-loaded production chunks
- ✅ Feed shows a fixed 7–10 posts per page (constant `FEED_PAGE_SIZE = 8`) so the count is identical across every screen size and device
- ✅ Feed Back/Next are page-level controls (they move whole pages of posts, not individual posts) with clamped, invalid-state-safe navigation
- ✅ Feed posts are sorted newest-first and paginated in order, so older posts appear on later pages
- ✅ Post timestamps are accurate with timezone-safe rendering and no minute/hour boundary drift
- ✅ In-call audio routing is hardened: the route is applied once and re-asserted only when remote media starts, removing session gaps and distortion
- ✅ Loudspeaker/earpiece routing is unified across devices: native builds use the `CallAudioRoute` Capacitor plugin and browsers use the Audio Output Devices API (`setSinkId`) on the shared remote-audio element, so the same toggle works on Chrome/Edge/Android web; browsers with no switchable output show "System default" instead of hiding the control
- ✅ A single in-call control bar hosts the mic mute control (distinct red/MicOff muted state) and the loudspeaker/earpiece toggle switch with an `aria-live` indicator naming the currently active output device
- ✅ Web logo and emblem ship on a fully transparent background (`logo.png`, `logo-192.png`, `logo-mark-128.png` plus the export pack), so they adopt whatever surface hosts them; OS-masked app icons (maskable PWA, iOS/Android app icons, favicon) keep their opaque plates as the platforms require
- ✅ Near-black backdrop keying in the export pack is de-fringed with premultiplied-alpha recovery, removing the dark halo and colour fringe at the logo edges
- ✅ Transparent-asset integrity is guarded by `tests/brandAssets.test.mjs`: alpha present, transparent corners, clean composites over white/black/navy, colours preserved, and platform icons still fully opaque
- ✅ Feed posts are explicitly sorted newest-first by creation date at render time (`sortFeedsByDateDesc`), so ordering is descending regardless of the input order and pages slice the sorted list in order
- ✅ The chat shell's `visualViewport` scroll listener is registered passive, so it can never block the main thread while scrolling

## Main Experience Areas
- Landing and auth: [src/pages/AuthLanding.jsx](src/pages/AuthLanding.jsx), [src/pages/Login.jsx](src/pages/Login.jsx), [src/pages/Register.jsx](src/pages/Register.jsx), [src/pages/ForgotPassword.jsx](src/pages/ForgotPassword.jsx), [src/pages/ResetPassword.jsx](src/pages/ResetPassword.jsx), [src/components/AuthShell.jsx](src/components/AuthShell.jsx)
- App routing and protection: [src/App.jsx](src/App.jsx), [src/components/ProtectedRoute.jsx](src/components/ProtectedRoute.jsx)
- Auth state and persistence: [src/lib/AuthContext.jsx](src/lib/AuthContext.jsx), [src/lib/supabase.ts](src/lib/supabase.ts)
- Chat UI and layout: [src/layouts/ChatLayout.jsx](src/layouts/ChatLayout.jsx), [src/pages/ChatPage.jsx](src/pages/ChatPage.jsx), [src/components/chat/ChatView.jsx](src/components/chat/ChatView.jsx), [src/components/chat/NotificationStack.jsx](src/components/chat/NotificationStack.jsx)
- Visual system and branding: [src/index.css](src/index.css), [index.html](index.html), [public/manifest.webmanifest](public/manifest.webmanifest)

## Key Implementation Notes
- Supabase is the production auth, database, storage, and realtime provider. `VITE_AUTH_PROVIDER=supabase` remains mandatory until every enabled surface is migrated.
- The theme system is persistent via localStorage and applies across the public and authenticated experience.
- The UI uses CSS-driven animations instead of package-heavy motion libraries for stability.
- Supabase schema is maintained as versioned migrations under [supabase/migrations](supabase/migrations); database changes are applied only with the explicit operator CLI, never during a web build.

## Current Feature Set
- Secure member registration with automatically generated member number
- Password-protected sign-in flow for returning users
- Protected chat area with responsive layout and chat panels
- Shared auth-shell header experience across public auth pages
- Premium-style incoming notification popups for messages and attachments
- Download options for Android, PC, Tablet, Mac, and iPhone through the landing page CTA section
- Wallpapers, settings, and profile-oriented chat customization

## Notes: UI & Formatting Updates
- Header: Replaced duplicated header markup with a shared `Header` component used across `AuthLanding.jsx`, `Login.jsx`, and `Register.jsx`. The same persistent branded header now appears on all auth pages, preserves current animations, and keeps the existing `Capacitor.isNativePlatform()` native platform guard.
- Brand logo animation: The `Header` logo now chooses a random animation style on each load and keeps that branded effect consistent across all public and auth routes.
- Nexus ID formatting: Nexus numbers are now rendered for display using the `10-XXXX-XXXX` pattern (e.g. `10-1234-5678`). The formatter is implemented in `src/lib/AuthContext.jsx` as `formatNexusIdForDisplay` and stored in session objects as `nexusIdDisplay` for UI rendering.
- Custom Nexus Number Input: Implemented `src/components/NexusNumberInput.jsx` that auto-formats the input as the user types and uses a mobile-optimized numeric keyboard.
- Multi-font Support: Added Google Fonts (Inter, Poppins, Roboto, Open Sans) and utility classes for easy font switching.
- Android APK hosting: The Android download button on the landing page will download `https://nexus-chat-sandy-alpha.vercel.app/app-release.apk` for Android web users (uses the `download` attribute).

## Next Priorities
- Verify the full auth and persistence flow in the browser
- Confirm Supabase table access and policies in the connected project
- Polish any remaining UI details and expand feature completeness across chat actions
