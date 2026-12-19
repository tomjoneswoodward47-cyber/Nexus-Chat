# Incoming-call notifications

How Nexus Chat rings a callee's device for a voice/video call — reliably, even
when the app is backgrounded, suspended, force-quit or the device is locked —
without Apple's VoIP Push / CallKit and with an open-source realtime server.

This document is the end-to-end integration guide: client → server → push →
native → ring. It accompanies the code, the Centrifugo deployment in
[server/realtime/README.md](../server/realtime/README.md), and the benchmark in
[push-latency-report.md](push-latency-report.md).

## Scope and platform limits (read this first)

The primary ring path is the existing **Supabase Realtime** broadcast inbox
(`nexus-call-inbox:<userId>`), which reaches a callee whose app process is alive
(foreground or background). It cannot wake an app the OS has suspended or
terminated. This feature adds a second, *wake-up* path for exactly that case:

| App state | Primary path (Realtime inbox) | Wake-up path (this feature) |
| --- | --- | --- |
| Foreground | ✅ ring | ✅ push (duplicate-safe) |
| Background (alive) | ✅ ring | ✅ push |
| Suspended (iOS) / killed (both) | ❌ no app code runs | ✅ **APNs alert (iOS) / FCM data (Android) wakes the app** |
| Device locked | — | ✅ full-screen incoming-call UI |

The wake-up path is deliberately built on **standard APNs alert pushes + a
Notification Service Extension (iOS)** and **high-priority FCM data messages +
a foreground service (Android)** instead of VoIP Push/CallKit. That choice:

- avoids PushKit/CallKit, whose App Store review requires a genuine VoIP use and
  draws repeated scrutiny, and
- keeps the app free of background-audio entitlements it does not otherwise need.

**Honest limit.** No mechanism can run app code on a device that is powered off
or fully offline; a push is stored by the provider and delivered when the device
reconnects (APNs `apns-expiration`, FCM `ttl` — both set to 45 s here, matching
the caller's ring timeout). A call that nobody can reach is recorded as a
delivery failure and retried on the next cycle, never faked.

## Architecture

```
Caller (CallContext)                    Callee device
  │ SUPABASE Realtime inbox ring ───────────────▶ handleRing()   ← primary, always
  │
  │ POST /api/realtime/call  (Bearer: caller Supabase JWT)
  ▼
┌──────────────────────── Vercel serverless ────────────────────────┐
│  api/realtime/[...path].js                                         │
│    ├── server/realtime/tokenHandler.js   → /api/realtime/token     │
│    └── server/realtime/callPushHandler.js→ /api/realtime/call      │
│          verify JWT (service role) → load call_push_subscriptions  │
│          → dispatchCallPush → APNs / FCM senders                   │
│          → one call_push_deliveries row per device                 │
└────────────────────────────────────────────────────────────────────┘
  │ APNs alert (priority 10, time-sensitive, mutable-content)  │ FCM data (high, ttl 45s)
  ▼                                                            ▼
  iOS: Notification Service Extension          Android: FirebaseMessagingService
       → full-screen incoming-call UI                 → IncomingCallService (phoneCall FGS)
  │                                                            │
  └──────────── NexusPush plugin emits `callNotification` ─────┘
                              ▼
                     callPush.js → normalizeIncomingCall → handleRing()
```

The **relay never sees plaintext call signalling**: Centrifugo channels carry
E2E-encrypted envelopes (`src/lib/signalCrypto.js`), and push payloads contain
only the minimum routing fields (call id, chat id, caller id/name/avatar, kind).

## iOS

Files:

- `ios/App/App/NexusPushPlugin.swift` — the Capacitor plugin (`NexusPush`).
- `ios/App/App/AppDelegate.swift`, `BridgeViewController.swift` — APNs
  registration, token forwarding, and notification routing.
- `ios/App/App/Info.plist` — background modes / notification keys.
- `ios/App/NexusNotificationService/` — the Notification Service Extension (NSE)
  with its own `Info.plist` and `README.md`.

How it works:

1. On launch the app calls `UIApplication.registerForRemoteNotifications()`.
2. APNs returns a device token → forwarded as the `pushToken` plugin event.
3. An incoming call arrives as a standard alert with `aps.mutable-content = 1`
   and `aps.interruption-level = time-sensitive`. iOS wakes the **NSE**, which
   reads the call fields, renders the incoming-call content, and (with a user
   tap) deep-links into the app.
4. On tap (or via `userNotificationCenter(_:didReceive:)`) the app brings the
   full-screen incoming-call UI to the front and calls `handleRing(call)` with
   the normalized payload — the same handler the Realtime inbox uses.

The full-screen incoming-call UI (answer/decline, call-quality indicator,
contact name/avatar, and the `incoming → connecting → active → ended` states) is
the existing React overlay in the WebView; the native layer only has to surface
the notification and foreground the app. Call state transitions continue to be
owned by `CallContext.jsx`.

**Operator setup (Xcode).** The `NexusNotificationService` target is already
checked into `ios/App/App.xcodeproj/project.pbxproj` — it is an `app-extension`
target that compiles `NotificationService.swift` from
`ios/App/NexusNotificationService/`, is embedded by the App target through an
*Embed Foundation Extensions* build phase (`dstSubfolderSpec = 13`), depends on
the App target via a `PBXTargetDependency`, and sets
`IPHONEOS_DEPLOYMENT_TARGET = 13.0`. Open the workspace and it is there; a fresh
target does **not** need to be created by hand.

What the operator supplies on top of the checked-in wiring:

1. **Signing team** — select your Apple Developer team on both the App and
   `NexusNotificationService` targets (`ProvisioningStyle = Automatic` is set).
   The extension's bundle id is `com.nexus.chat.app.NexusNotificationService`.
2. **Capability** — enable *Push Notifications* (and *Background Modes →
   Remote notifications*) on the App target.
3. **APNs Auth Key** — create an **APNs Auth Key (.p8)** in the Apple Developer
   portal and note its **Key ID** and your **Team ID**; paste them (with the key)
   into the server env as `APNS_KEY_ID` / `APNS_TEAM_ID` / `APNS_PRIVATE_KEY`
   (`APNS_TOPIC` defaults to `com.nexus.chat.app`). A `.p8` provider token needs
   no certificate renewal.

`npm run readiness:calling` verifies the target wiring structurally (product
type, Sources phase, embed phase, dependency, deployment target) so a broken
`project.pbxproj` edit fails the gate before release.

**App Store compliance.** Standard alert pushes and a service extension are
first-class, documented iOS features; no PushKit/CallKit entitlement is claimed,
so there is nothing to justify in review beyond the ordinary notifications
permission. The app never executes indefinite background audio.

## Android

Files:

- `android/app/src/main/java/com/nexus/chat/app/NexusPushPlugin.java` — the
  Capacitor plugin (`NexusPush`); replays a token/call retained before `load()`.
- `android/app/src/gms/java/com/nexus/chat/app/NexusMessagingService.java` —
  `FirebaseMessagingService` entry point. It lives in the `gms` source set (with
  its manifest overlay) so the Firebase-free `foss` flavour never compiles or
  registers it.
- `IncomingCallService.java` — the `phoneCall`-typed **foreground service** that
  keeps the ring alive and owns the notification lifecycle.
- `CallNotifications.java` — builds the high-priority, `CallStyle` notification
  with a full-screen intent.
- `android/app/src/main/res/drawable/ic_call.xml` — the call notification icon.
- `AndroidManifest.xml`, `build.gradle`, `strings.xml` — permissions, services,
  channel name, and the `gms`/`foss` flavours with the conditional Firebase
  plugin.

How it works:

1. `NexusPushPlugin` registers the FCM token and forwards it as `pushToken`.
2. A high-priority **data** message (plus an APNs overlay so one dispatch serves
   both platforms) reaches `NexusMessagingService` even when the app is killed.
3. The service starts `IncomingCallService`, which posts a `nexus-calls` channel
   notification: on API 31+ a `CallStyle` notification, otherwise a full-screen-
   intent notification, always `CATEGORY_CALL` + `IMPORTANCE_HIGH` +
   `setFullScreenIntent`.
4. Tapping **Answer** (or the full-screen intent) foregrounds the app and fires
   the `callNotification` plugin event → `handleRing`.

**Operator setup (Android).**

1. Create a Firebase project, add an Android app with package `com.nexus.chat.app`,
   and download `google-services.json` into `android/app/`.
   The Gradle plugin is applied **only when that file exists and the Firebase-free
   `foss` flavour is not the sole variant being built**, so the build stays green
   in a fork without the secret and the `foss` build never generates Firebase
   resources.
2. Permissions declared in the manifest: `POST_NOTIFICATIONS` (API 33+),
   `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_PHONE_CALL`, `USE_FULL_SCREEN_INTENT`,
   `WAKE_LOCK`.
3. Battery optimisation: the foreground service is typed `phoneCall`. Ask the
   user to whitelist the app from OEM battery optimisation
   (`ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`) on first call, since several
   OEMs otherwise reap background services.

**Edge cases handled.**

- **Do-not-disturb:** `time-sensitive` / `CATEGORY_CALL` notifications are allowed
  through DND when the user grants "override DND" for the app; the channel is
  created at `IMPORTANCE_HIGH` so the heads-up + full-screen intent fire.
- **Locked device:** the full-screen intent launches the incoming-call UI over
  the lock screen (`setShowWhenLocked`).
- **App background restrictions:** a killed app is woken by the FCM data message;
  short-lived OEM kills during the ring are recovered by the foreground service.
- **Stale token:** an FCM `404 UNREGISTERED` marks the delivery `failed` and the
  row is a candidate for pruning.

## Server deployment

### 1. Realtime signalling server (Centrifugo)

Self-hosted, open source (Apache-2.0). Full operator guide:
[server/realtime/README.md](../server/realtime/README.md).

```sh
cd server/realtime
export CENTRIFUGO_TOKEN_HMAC_SECRET="$(openssl rand -base64 48)"
docker compose up -d            # listens on :8000
```

The client endpoint is `/connection/websocket`. Set `VITE_REALTIME_URL` to the
`wss://` URL in production; leave it empty to keep the client inert (Supabase
Realtime continues to carry the live call handshake). The server exposes three
namespaced channels with presence + history + recovery, giving presence
detection, offline queuing and automatic reconnect.

### 2. Token endpoint

`POST /api/realtime/token` (Bearer = the user's Supabase access token) returns a
Centrifugo connection token plus one subscription token per channel the caller
may join:

```jsonc
{ "token": "<connection jwt>", "subscriptions": { "nexus-call-inbox:<uid>": "<jwt>", "nexus-presence:<uid>": "<jwt>" } }
```

The HMAC secret never leaves the server, so a client can only obtain tokens for
its own channels. Token minting lives in `server/realtime/centrifugoToken.js`.

### 3. Push relay endpoint

`POST /api/realtime/call` — route a call alert to every device the callee has
registered.

Request (Bearer = caller's Supabase JWT):

```jsonc
{ "userId": "<callee uuid>", "callId": "uuid", "chatId": "uuid", "kind": "voice|video",
  "fromName": "Ada", "fromAvatar": "https://…" }
```

Response:

```jsonc
{ "callId": "uuid", "delivered": 1, "queued": 0, "failed": 1, "devices": 2 }
```

Status codes: `405` non-POST, `403` bad origin, `401` bad session, `400` missing
fields / pushing to self, `503` push not configured, `200` fan-out summary.
Every device gets a `call_push_deliveries` row (`status` ∈ `sent` / `failed` /
`queued`); `queued` is the retryable state used when a provider is not configured
or a device has no sender, so nothing is dropped.

## Client integration

Everything the app needs is in `src/lib/callPush.js` and is wired in
`src/lib/CallContext.jsx`.

**Callee side** (already done in `CallProvider`):

```js
import { startCallPush } from './callPush'

useEffect(() => {
  let stop = () => {}
  let active = true
  startCallPush({
    client: supabase,
    getUserId: () => userIdRef.current,   // registers call_push_subscriptions
    onCall: (call) => { handleRing(call) }, // same handler as the Realtime inbox
  }).then((s) => { if (active) stop = s })
  return () => { active = false; stop() }
}, [userId, handleRing])
```

**Caller side** (already done — after the Realtime inbox ring succeeds):

```js
import { dispatchCallNotification } from './callPush'

dispatchCallNotification({
  getAccessToken: async () => (await supabase?.auth.getSession())?.data?.session?.access_token,
  userId: peerId, callId: id, chatId: target.chatId, kind, fromName, fromAvatar,
}).catch(() => {})   // best-effort; a push failure never aborts the call
```

### `NexusPush` plugin contract

`callPush.js` reaches the native plugin through `globalThis.Capacitor.Plugins.NexusPush`
(no npm import), so it is inert on the web and in tests. The plugin implements:

| Method / event | Purpose | Returns |
| --- | --- | --- |
| `requestPermissions()` | ask for notification permission | `{ granted: boolean }` |
| `getToken()` | current device token | `{ token, platform: "ios" \| "android" }` |
| `pushToken` (event) | token issued/refreshed | `{ token, platform }` |
| `callNotification` (event) | incoming call (incl. cold start) | `{ type:"call", callId, chatId, fromUserId, fromName, fromAvatar, kind }` |

`normalizeIncomingCall()` rejects anything without a `callId` and `fromUserId`,
so a stray push can never ring the app.

### Environment variables

Every variable below is declared in [.env.example](../.env.example). `VITE_` keys
are browser-safe and ship in the bundle; the rest are server-only and must never
carry a `VITE_` prefix. PEM values (`APNS_PRIVATE_KEY`, `FCM_PRIVATE_KEY`) may be
single-line with literal `\n` line breaks.

| Variable | Scope | Purpose | Expected format | Development | Preview / staging | Production |
| --- | --- | --- | --- | --- | --- | --- |
| `VITE_REALTIME_URL` | browser | Base WebSocket URL of the Centrifugo server the client connects to | `wss://<host>/connection/websocket` (or `ws://` locally) | empty (client inert) or `ws://localhost:8000/connection/websocket` | staging `wss://…` or empty | required for the realtime transport: `wss://rt.<domain>/connection/websocket` |
| `CENTRIFUGO_TOKEN_HMAC_SECRET` | server | HS256 key that signs Centrifugo connection/subscription tokens; must equal the value the container runs with | ≥32 random bytes, base64 or hex | optional (tokens only minted when set) | required if the realtime URL is set | required |
| `APNS_TEAM_ID` | server | Apple Developer Team ID | 10 alphanumeric chars | — | — | required for iOS push |
| `APNS_KEY_ID` | server | APNs Auth Key ID | 10 alphanumeric chars | — | — | required for iOS push |
| `APNS_PRIVATE_KEY` | server | Contents of the `.p8` Auth Key (ES256) | PEM `-----BEGIN PRIVATE KEY-----` | — | — | required for iOS push |
| `APNS_TOPIC` | server | APNs topic = the app bundle id | `com.nexus.chat.app` | — | `com.nexus.chat.app` | `com.nexus.chat.app` |
| `APNS_ENV` | server | Which APNs host to use | `production` (default) or `sandbox` | `sandbox` | `sandbox` | `production` |
| `FCM_PROJECT_ID` | server | Firebase project id | from the service-account JSON | — | — | required for Android push |
| `FCM_CLIENT_EMAIL` | server | Service-account client email (used to sign the OAuth2 JWT) | `<name>@<project>.iam.gserviceaccount.com` | — | — | required for Android push |
| `FCM_PRIVATE_KEY` | server | Service-account private key | PEM `-----BEGIN PRIVATE KEY-----` | — | — | required for Android push |

An unconfigured provider (or an unset `VITE_REALTIME_URL`) is not an error: the
call-push dispatcher records those devices as `queued` and the client falls back
to Supabase Realtime signalling, so a partially provisioned environment still
places calls. `npm run env:validate` warns about a malformed URL, a weak
Centrifugo secret, or a partially configured APNs/FCM group;
`npm run readiness:calling` is the hard gate that blocks go-live until the
required values are present and strong.

### Provisioning the secrets

`scripts/generate-calling-secrets.mjs` provisions these keys:

```bash
npm run secrets:calling          # preview (no writes)
npm run secrets:calling -- --write   # persist into .env.local
npm run secrets:calling:check    # validate the current values (exit 1 if weak/pending)
```

- **`CENTRIFUGO_TOKEN_HMAC_SECRET` is minted here** at 384-bit strength (48
  random bytes, base64). We own both the token endpoint and the Centrifugo
  container, so this secret is ours to generate. Re-running keeps an existing
  strong value; pass `--force` to rotate it deliberately (then re-deploy the
  server and the token endpoint together).
- **`APNS_*` / `FCM_*` are never fabricated.** The `.p8` key + Team/Key IDs come
  from the Apple Developer portal; the FCM service-account values come from a
  Firebase console JSON. The script scaffolds them as blank placeholders and
  *validates* their format once pasted — a fabricated key would only break pushes
  silently, so an unset value is reported as `pending`, never as success.

The values live only in the gitignored `.env.local` (local) and Vercel's
environment variables (production) between the markers
`# >>> calling-notifications (managed …)` / `# <<< calling-notifications (managed) <<<`.
`npm run readiness:calling` re-checks their presence and strength
(`config.operator_secrets`, `config.secret_strength`).

### Database

`supabase/migrations/20261206010000_call_push_deliveries.sql` (mirrored in
[docs/supabase-schema.sql](supabase-schema.sql)) adds:

- `public.call_push_subscriptions` — written by the callee client under RLS
  (`auth.uid() = user_id`), read by the relay with the service role.
- `public.call_push_deliveries` — one row per device per call, service-role only,
  with a partial index on `status = 'queued'` for a retry job.

## Testing and validation

### Automated

```bash
npm run test:realtime         # E2E crypto, Centrifugo token minting, WS client
npm run test:callpush         # plugin glue, APNs/FCM dispatch, latency harness
npm run test:calling-secrets  # secret generation, strength + format validation
npm run test:schema           # migration + canonical-schema conventions
npm run test:readiness        # go-live readiness gate (incl. NSE target wiring)
npm run lint                  # eslint + AGENTS.md project rules
npm run bench:push            # regenerate docs/push-latency-report.md
npm run readiness:calling     # full operator go-live gate (writes the readiness report)
```

`tests/callPushRelay.test.mjs` covers the APNs/FCM payload shapes, provider
error and stale-token handling, and per-platform routing; `tests/pushLatency.test.mjs`
drives **120+ consecutive call cycles per network profile** and asserts every
device row is accounted for.

### Benchmark

`npm run bench:push` (see [push-latency-report.md](push-latency-report.md)) runs
120 cycles per profile. Representative result (seed 20261206, 2 devices/call):

| Profile | Success rate | Delivery p50 | p95 | max | < 1 s (p95) |
| --- | --- | --- | --- | --- | --- |
| Wi-Fi | 99.6% | 30 ms | 48 ms | 50 ms | PASS |
| 4G / LTE | 99.6% | 83 ms | 114 ms | 120 ms | PASS |
| 3G | 96.3% | 514 ms | 762 ms | 798 ms | PASS |
| Unstable | 87.9% | 691 ms | 1086 ms | 1142 ms | FAIL (tail) |

The relay's own fan-out stayed sub-millisecond p95 on every profile. Delivery
latency is a **modelled** provider leg; the matrix below is what proves real
handset behaviour.

### Device acceptance matrix

| # | State | Steps | Expected |
| --- | --- | --- | --- |
| 1 | Foreground | Place a call, callee in-app | In-app overlay; push arrives too (no double-ring) |
| 2 | Background | Callee switches apps | Push + notification; tap rings in-app |
| 3 | Force-quit / suspended | Kill callee app, then call | Push wakes app; incoming-call UI shown |
| 4 | Locked device | Lock, then call | Full-screen incoming-call UI over lock screen |
| 5 | DND | Enable DND, call | Time-sensitive call notification still surfaces |
| 6 | Decline | Tap Decline | Caller sees declined; `call_push_deliveries` = `sent` |
| 7 | Ring timeout | Let it ring 45 s | Caller `missed`; delivery already recorded |
| 8 | Offline callee | Airplane mode, call, restore | Provider queues ≤45 s, delivers on reconnect |
| 9 | Stale token | Uninstall/reinstall callee | Next call records `failed` (APNs 410 / FCM 404) |
| 10 | Server down | Stop the app server, call | Realtime inbox ring still works; relay `failed`, no crash |

Run #1–#10 on both platforms and repeat #3/#4 for **100+ consecutive cycles**,
logging delivery latency from the provider (`provider_id` / `http_status` in
`call_push_deliveries`) plus the device-side ring timestamp.

### Error handling

- A push-sender throw is caught and recorded as `failed` — never an uncaught
  rejection (`dispatch.js`).
- A device with no sender, or an unconfigured provider, is recorded `queued`
  (retryable), never dropped.
- The caller side is best-effort: a non-2xx or network failure from
  `/api/realtime/call` returns `{ ok: false }` and the call proceeds on the
  Realtime path.
- The Centrifugo client keeps a bounded outbox and replays on reconnect
  (`createDeliveryQueue` in `src/lib/realtimeSignaling.js`), so a transient
  socket drop queues signalling rather than losing it.

## Deliverables

- **iOS native:** `NexusPushPlugin.swift`, `AppDelegate.swift`,
  `BridgeViewController.swift`, `Info.plist`, and the `NexusNotificationService`
  extension.
- **Android native:** `NexusPushPlugin.java`, `NexusMessagingService.java`,
  `IncomingCallService.java`, `CallNotifications.java`, `ic_call.xml`, manifest
  and Gradle wiring.
- **Realtime server:** `server/realtime/` (Centrifugo `config.json`,
  `docker-compose.yml`, `README.md`, token minting, push handler) and
  `server/push/` (APNs + FCM senders, dispatch).
- **Integration guide:** this document.
- **Benchmark report:** [push-latency-report.md](push-latency-report.md), produced
  by `npm run bench:push`.
