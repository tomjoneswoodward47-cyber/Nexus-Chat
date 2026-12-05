# Encrypted chat stuck on the "unable to decrypt" placeholder

Status: implemented and verified
Scope: decrypt path (`src/lib/crypto/e2ee.js`) and the chat transcript reader
(`src/components/chat/ChatView.jsx`)
Tests: `tests/e2ee.test.mjs` — run with `npm run test:e2ee`
Protocol: `ECDH-P256+AES-256-GCM` (unchanged) · No schema change required

## Symptom

A recipient opened a chat and a message that should have been readable stayed on
the shared placeholder instead of its text:

> 🔒 Encrypted message — unable to decrypt

The common trigger was timing: the message arrived **before** the sender's public
key was reachable from the key directory, or the sender (re)published a key
mid-session from a new device. Once the key became available the placeholder
never cleared, until the app was reopened or a new message changed the transcript.
The message itself was never lost — it decrypted correctly after a reload.

## Root cause

Two caches along the decrypt path were written but never invalidated on failure,
and the transcript reader never retried a message it had already attempted.

1. **Stale peer key + derived key caches.** In
   [e2ee.js](file:///c:/Users/User$/Downloads/welcome-hub/src/lib/crypto/e2ee.js),
   `peerPublicKeys` (chatId → peer key) and `chatKeyCache`
   (chatId → derived AES key) are module-level `Map`s. `getPeerPublicKey` cached
   whatever the directory returned, and `getChatKey` cached the derived key with
   no failure handling. If a fetch or derivation failed — or a contact rotated a
   key after it was cached — the stale entry stayed put and every later decrypt
   replayed the same bad key. The existing `clearPeerKeyCache` helper was never
   wired into the failure path.

2. **The reader never retried within a transcript.** In
   [ChatView.jsx](file:///c:/Users/User$/Downloads/welcome-hub/src/components/chat/ChatView.jsx),
   `decryptAttemptsRef` marks each message id as attempted and is only reset when
   the message list changes. A message that failed once stayed on the placeholder
   for as long as the list was unchanged — no retry when a key arrived late.

The mandatory-encryption build, the versioned envelope, the
`messages_text_requires_encryption` CHECK constraint, and the key-directory RPCs
were all correct and green; the defect was purely this un-invalidated cache plus a
one-shot attempt set.

```mermaid
sequenceDiagram
    participant R as Recipient app
    participant D as Key directory
    R->>D: list_chat_public_keys (sender key not published yet)
    D-->>R: no peer key  %% cached as "absent"/stale -> failure
    R->>R: decrypt fails -> placeholder set, id marked attempted
    Note over R: key published later, but cache + attempt set never reset
    R->>R: stuck on "unable to decrypt" until reopen
```

## Changes

### 1. Invalidate the cache on failure — `src/lib/crypto/e2ee.js`

- `getChatKey` now attaches a `.catch` to the cached derivation promise and evicts
  the entry from `chatKeyCache` when it rejects, so a rejected derivation is never
  replayed ([e2ee.js](file:///c:/Users/User$/Downloads/welcome-hub/src/lib/crypto/e2ee.js#L215-L221)).
- `decryptMessage` wraps its work in `try/catch`; on any failure it calls
  `clearPeerKeyCache(chatId)` before rethrowing, dropping both the cached peer key
  and the derived key so the next attempt re-reads the directory
  ([e2ee.js](file:///c:/Users/User$/Downloads/welcome-hub/src/lib/crypto/e2ee.js#L254-L274)).

### 2. Bounded self-heal retry — `src/components/chat/ChatView.jsx`

- After a decrypt wave, the failures are counted per message id
  (`decryptFailuresRef`) and up to `MAX_DECRYPT_RETRIES` (3) are retried after
  `DECRYPT_RETRY_DELAY_MS` (2500 ms) by clearing their attempt markers and bumping
  `decryptRetryTick` to re-run the effect. Retries stay bounded; a genuinely
  unreadable payload never loops
  ([ChatView.jsx](file:///c:/Users/User$/Downloads/welcome-hub/src/components/chat/ChatView.jsx#L302-L334)).
- The retry timer is cleared on chat change and before rescheduling, so at most
  one is pending.

### 3. Regression tests — `tests/e2ee.test.mjs`

- A behavioural test proving a failed decrypt evicts the cached peer key so the
  next attempt re-reads the directory.
- Source-contract tests that fail if the `clearPeerKeyCache`-on-failure, the
  rejected-derivation eviction, or the bounded retry is removed
  ([e2ee.test.mjs](file:///c:/Users/User$/Downloads/welcome-hub/tests/e2ee.test.mjs#L358-L406)).

## Verification evidence (commands actually run)

| Check | Command | Result |
| --- | --- | --- |
| E2EE suite (incl. 3 new tests) | `npm run test:e2ee` | **Pass 27 / Fail 0** |
| Chat/chat-schema suites | `node --test tests/chatLastMessage.test.mjs tests/chatPreview.test.mjs tests/chatProtocol.test.mjs tests/chatAttachments.test.mjs tests/supabaseSchema.test.mjs` | **Pass 46 / Fail 0** |
| Full suite | `node --test tests/*.test.mjs` | **Pass 555 / Fail 0** |
| Lint + project rules | `npm run lint` | **Exit 0** (all four project rules hold) |
| Production build | `npm run build` | **Exit 0** (`built in 13.95s`) |

## Behaviour after the fix

- A message received before the sender's key is reachable now heals on its own:
  a failed decrypt drops the stale key material and the reader retries a bounded
  number of times, clearing the placeholder once the key resolves.
- A contact who rotates or republishes a key mid-session is picked up without
  reopening the app.
- Nothing about the security model changed: text is still stored as the versioned
  `ECDH-P256+AES-256-GCM` envelope, sends still fail closed with no plaintext
  fallback, and both persistence adapters and the database still reject plaintext
  text/sticker rows.

## Scope and limitations

- **No schema change was needed.** The fix is entirely client-side; the existing
  migrations, `docs/supabase-schema.sql`, the key-directory RPCs, and the
  `messages_text_requires_encryption` constraint are unchanged, so no forward
  migration was added.
- **Device-local keys (pre-existing, unchanged).** Private keys live only in
  `localStorage` (`nexus_e2ee_keys`), so the same account on a second device
  cannot read history encrypted on the first device
  ([e2ee-default-enablement.md](file:///c:/Users/User$/Downloads/welcome-hub/docs/e2ee-default-enablement.md)).
  A message whose key is genuinely gone still shows the placeholder after the
  bounded retries — that is the intended fail-closed behaviour, not the bug fixed
  here.
- **Group chats (latent, unchanged).** `list_chat_public_keys` is
  participant-scoped; the current reader resolves the first other participant's
  key. There is no group-creation UI, so this is latent.
- The automated evidence above is unit/source-contract level plus a production
  build. Confirmatory live on-hardware testing across real networks and devices
  remains part of the existing physical testing backlog in
  [next-issue-priority.md](file:///c:/Users/User$/Downloads/welcome-hub/docs/next-issue-priority.md).
