# Call tracing

End-to-end tracing for voice and video call sessions. Every call produces one
durable **trace document**: an ordered, gap-free timeline of lifecycle
transitions, media-quality samples, interruptions, errors and the termination
outcome. Documents are buffered locally first and synced to the backend later, so
a call recorded while the app was backgrounded or offline still reaches the
server intact.

## Scope and platform limits (read this first)

The trace engine runs in the shared JavaScript layer, so it works on the web and
inside the Capacitor Android/iOS WebViews **for as long as the app process is
alive** — foreground or background. This covers the overwhelming majority of the
task's scenarios:

| Scenario | Covered | Notes |
| --- | --- | --- |
| Foreground call, live UI | ✅ | Every event recorded as it happens. |
| App backgrounded mid-call | ✅ | The WebView keeps running; events keep appending; the outbox keeps flushing. |
| Device offline mid-call | ✅ | Events buffer locally; the outbox uploads on reconnect. |
| Tab closed / app killed mid-call | ⚠️ partial | The timeline up to the last persisted event is kept and uploaded on the next app launch. No further events can be recorded once the process is gone. |
| Incoming call while the app is fully terminated | ❌ not traced | No app code runs after OS-level termination. Waking a terminated app for an incoming call requires **VoIP Push + CallKit (iOS)** and **FCM high-priority data + a foreground service (Android)** — native code that is intentionally out of scope here (see [AGENTS.md](../AGENTS.md): this path stays JS-only until native work is scheduled). |

**Honest completeness statement.** "100% trace completeness under all operating
conditions" is achievable **while any app process is alive**, and that is what
this implementation guarantees (a contiguous `seq` timeline with no gaps). It is
*not* achievable for a call that both starts and ends while the app is
OS-terminated, because no code of ours runs. We persist the partial timeline and
flush it on next launch rather than pretend otherwise. Closing that final gap is
a native, per-platform effort (VoIP Push/CallKit, Android foreground service) and
is tracked as a follow-up rather than faked here.

## Architecture

```
CallContext.jsx  ──record──▶  callTrace.js         callTraceSync.js
 (lifecycle,        events     durable localStorage   outbox: 30s interval +
  quality, controls)           ring buffer (100)      reconcile on online/focus
                                       │                       │
                                       └──── traceToRow ───────┴──▶ public.call_traces
```

- **`src/lib/callTrace.js`** — pure, dependency-injected store. No React, no
  Supabase, no network. Owns the document shape, the event vocabulary, the
  hashing helpers and the durable ring buffer. Fully unit-testable.
- **`src/lib/callTraceSync.js`** — the outbox. Drains pending documents to
  `public.call_traces` via idempotent upserts, marks delivered ones synced, and
  never throws. Flushes every 30 s while a call grows, and immediately on
  `online` / window `focus` / tab visible.
- **`src/lib/CallContext.jsx`** — the single producer. Every lifecycle point
  appends an event through module-scope helpers that are best-effort (`try/catch`
  so tracing can never break a call) and don't touch hook dependency arrays.
- **`supabase/migrations/20261206000000_call_traces.sql`** (+ the same block in
  `docs/supabase-schema.sql`) — the table, indexes, RLS.

## Trace data schema (schemaVersion 1)

### Session document (local, `nexus-call-traces-v1`)

```jsonc
{
  "schemaVersion": 1,
  "callId": "uuid",
  "direction": "incoming | outgoing",
  "kind": "voice | video",
  "peerRef": "16-hex",          // refHash(peerId), never the raw id
  "chatIdRef": "16-hex",        // refHash(chatId), never the raw id
  "engine": "webrtc | native",  // transport actually used
  "platform": "web | android | ios",
  "startedAt": 1700000000000,   // epoch ms
  "endedAt": 1700000060000,     // epoch ms, null while live/after a crash
  "durationMs": 60000,          // null until ended
  "outcome": "completed",       // null until ended
  "eventCount": 12,
  "events": [ /* see below */ ],
  "synced": false               // true once the backend acknowledged it
}
```

### Event (append-only, contiguous `seq`)

```jsonc
{ "seq": 0, "at": 1700000000100, "type": "initiated", "kind": "voice" }
```

`seq` starts at `0` and increments by one — a missing number is a detected gap.
`at` is epoch ms. Extra scalar/one-level-nested fields carry per-event detail.

### Event vocabulary (`CALL_TRACE`)

| Group | Events |
| --- | --- |
| Lifecycle | `initiated`, `received`, `accepted`, `ready`, `ended` |
| Handshake | `offer_sent`, `offer_received`, `answer_sent`, `answer_received`, `connected` |
| Interruptions | `ice_restart`, `interrupted`, `engine_failure` |
| Media quality | `quality`, `quality_adapted` |
| Media/participants | `remote_audio`, `remote_video`, `local_track_ended` |
| Controls | `mute`, `camera`, `camera_switched`, `video_started`, `speaker` |

### `public.call_traces` row

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid | PK, `gen_random_uuid()` |
| `user_id` | uuid | FK `auth.users(id)`; **must equal `auth.uid()`** (RLS) |
| `call_id` | text | client call id; unique per `user_id` |
| `schema_version` | int | currently `1` |
| `direction` | text | `incoming` / `outgoing` |
| `kind` | text | `voice` / `video` |
| `peer_ref`, `chat_id_ref` | text | one-way `refHash` references |
| `engine` | text | `webrtc` / `native` |
| `platform` | text | `web` / `android` / `ios` |
| `outcome` | text | see outcomes below |
| `started_at`, `ended_at` | timestamptz | from the epoch-ms locals |
| `duration_ms` | int | `>= 0` |
| `event_count` | int | `>= 0` |
| `events` | jsonb | the ordered event array |
| `created_at`, `updated_at` | timestamptz | `updated_at` maintained by trigger |

Unique constraint `(user_id, call_id)` makes the sync upsert idempotent.
Indexes: `(user_id)` and `(user_id, started_at desc)`.

### Termination outcomes

`outcomeFromError()` maps the user-facing ending text to a stable value:
`completed`, `no_answer`, `declined`, `busy`, `missed`, `unreachable`,
`connection_lost`, `failed`.

## Privacy

- Peer and chat identifiers are stored only as `refHash` values — a deterministic
  64-bit (cyrb53) hash rendered as 16 hex chars. It is a correlation aid, **not**
  a security boundary.
- No media, no SDP, no raw identifiers ever reach a trace.
- `user_id` is attached server-side from the authenticated session at sync time;
  RLS (`auth.uid() = user_id`) prevents any user from reading another's traces.
- `cleanData()` drops non-serializable values and nulls non-finite numbers, so a
  stray object can never bloat or corrupt a row.

## Integration guide

Recording is one call at any lifecycle point:

```js
import { CALL_TRACE } from './callTrace'

traceStart({ callId, direction, kind, peerRef: refHash(peerId), chatIdRef: refHash(chatId), engine, platform })
traceEvent(callId, CALL_TRACE.CONNECTED, { engine })
traceEvent(callId, CALL_TRACE.QUALITY, { rttMs, lossPct, framesPerSecond, tier })
traceEnd(callId, { outcome: outcomeFromError(errorText) })
```

Guidelines:

1. **Start the session** the moment a call is initiated or received, before any
   I/O, so the earliest events are captured.
2. **Record, don't replace.** Append events; never mutate the `events` array by
   hand.
3. **End exactly once.** `traceEnd` is a no-op if the session is already sealed,
   so racing endings are safe.
4. **Best-effort only.** Wrap in the provided helpers; tracing must never throw
   into call control. (The helpers already do.)
5. **Don't add a raw identifier** to event data — hash it or omit it.
6. **New event types** go in the `CALL_TRACE` map so producers and any consumer
   agree on the spelling; bump `TRACE_SCHEMA_VERSION` only for breaking shape
   changes.

Starting the outbox (already done in `CallProvider`):

```js
useEffect(() => {
  const stop = startCallTraceSync(callTraceStore, { getUserId: () => userIdRef.current })
  return stop
}, [])
```

Adding a migrated surface later: the outbox writes with the Supabase client and
RLS. **When Appwrite auth is enabled, the outbox is a deliberate no-op** (there
is no Supabase session, so `auth.uid()` is null and RLS would reject the write);
traces stay in the local buffer until the surface is migrated to the
server-verified Appwrite gateway, per AGENTS.md.

## Persistence, offline sync and "no gaps"

- **Durable first.** Every append writes the whole buffer back to `localStorage`,
  so the timeline survives a tab close, WebView backgrounding or process kill.
- **Bounded.** The buffer keeps the newest `TRACE_LIMIT` (100) sessions. On
  overflow it drops the oldest *already-synced* session first and only falls back
  to dropping the oldest unsynced one when it must — so a long offline stretch
  never silently discards a call that hasn't reached the server.
- **Gap-free while alive.** Contiguous `seq` on every event; a gap is detectable
  by inspection.
- **Idempotent sync.** Sessions are upserted whole on `(user_id, call_id)`. Any
  new event flips `synced` back to false and the next flush replaces the row with
  the complete timeline — re-sends never duplicate.
- **Reconnect-aware.** Flushes on a 30 s interval and on `online` / `focus` /
  visible, so a call recorded offline lands as soon as connectivity returns.

## Performance impact

- Appends are O(1) plus one JSON write of a bounded buffer (≤100 small docs).
- The outbox touches the network at most once per 30 s per device while idle, and
  upserts only changed sessions (usually just the live call).
- Quality sampling reuses the existing 5 s RTCP loop — tracing adds no new timer.
- All buffer I/O is wrapped in `try/catch`; a full quota degrades to in-memory
  tracing rather than perturbing the call.

## Validation

### Automated

```bash
npm run test:calltrace   # 12/12 — store, durability, outbox, schema mapping, privacy
npm run test:schema      # schema + migration conventions
npm run lint             # eslint + AGENTS.md project rules
```

`tests/callTrace.test.mjs` covers: contiguous ordered timeline with outcome and
duration; idempotent `startSession`; **durability across a simulated process
restart**; pending/synced transitions; identifier hashing; outcome mapping;
row mapping with ISO timestamps and privacy hash; outbox upsert + partial-failure
handling; offline no-op; anonymous skip; buffer bounding; stable keys/platform.

### Manual test matrix (device acceptance)

| # | Scenario | Steps | Expected trace |
| --- | --- | --- | --- |
| 1 | Normal call | Place and end a call. | Full timeline, `outcome: completed`, correct `duration_ms`. |
| 2 | Backgrounded mid-call | Start a call, switch apps for 30 s, return, end. | Continuous timeline with no `seq` gap across the background window. |
| 3 | Offline mid-call | Start a call, enable airplane mode, end, restore network. | Row appears after reconnect with the pre-offline events intact. |
| 4 | Closed mid-call | Start a call, force-close the app, reopen. | Partial timeline (up to the last event) uploaded on next launch; `ended_at` null. |
| 5 | Crash mid-call | Start a call, kill the process, reopen. | Same as #4 — buffered up to the last write. |
| 6 | Missed / declined / busy | Ring and let it time out / decline / ring a busy peer. | `outcome` is `missed` / `declined` / `busy` with a `received` and `ended` event. |
| 7 | Network change | Start a call, toggle Wi-Fi ↔ mobile data. | `interrupted` then `ice_restart` then `connected`. |
| 8 | Video upgrade + controls | Start voice, enable video, mute, switch camera, toggle speaker. | `video_started`, `mute`, `camera_switched`, `speaker` events, plus `quality` samples. |
| 9 | Cross-platform | Repeat #1–#8 on web, Android and iOS. | `platform` matches (`web`/`android`/`ios`); identical event vocabulary. |

Verify server-side with:

```sql
select call_id, direction, kind, platform, outcome, duration_ms, event_count
  from public.call_traces
 order by started_at desc
 limit 20;
```

A `event_count` equal to `jsonb_array_length(events)` and contiguous `seq`
values confirm a gap-free timeline.
