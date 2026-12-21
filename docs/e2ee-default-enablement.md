# Chat encryption setup

The app keeps a device-side end-to-end encryption (E2EE) key toolchain — the key
pair, the published-key directory and the safety-number check — but **new text
messages are written as readable content**. Encryption is no longer forced on the
send path.

## What the app provides

- A device key pair is generated on the device and stays in `localStorage`
  (`nexus_e2ee_keys`). It is never uploaded; only the public key can be published to
  `public.e2ee_public_keys` via the `publish_e2ee_public_key` RPC.
- The protocol is `ECDH-P256+AES-256-GCM`: an ECDH P-256 key agreement deriving an
  AES-256-GCM key, implemented with the Web Crypto API
  (`src/lib/crypto/e2ee.js`).
- `src/lib/crypto/e2ee.js` exposes `getMyPublicKey`, `generateSafetyNumber`,
  `encryptMessage`, `decryptMessage`, `list_chat_public_keys` and
  `publish_e2ee_public_key`. **Settings → Privacy & Security** shows the
  "Text message encryption" control and the safety number.

## Send path

- New text and sticker messages are sent as readable content and stored as such; the
  per-row `messages.encrypted` flag is `false` for them.
- If key material is missing, sending still works — the send path no longer blocks
  on encryption.

## Legacy ciphertext

- Rows written before the change may still hold the versioned
  `ECDH-P256+AES-256-GCM` envelope. The reader decrypts those as a recovery path and
  never replaces an unreadable row with a blocking placeholder
  ([e2ee-decrypt-self-heal.md](file:///c:/Users/User$/Downloads/welcome-hub/docs/e2ee-decrypt-self-heal.md)).
- Private keys are device-only, so a message encrypted on one device cannot be read
  on another device signed into the same account.

## Audit status

- `public.members.e2ee_enabled` and `e2ee_key_published_at` mirror the device
  outcome for audit; only the authenticated owner can write them, via
  `public.set_my_e2ee_status(...)` (RLS-safe, `security definer`, `auth.uid()`
  guarded).

## Schema

- The `messages_text_requires_encryption` CHECK constraint was dropped by
  `supabase/migrations/20261218000000_allow_plaintext_chat_messages.sql`, so the
  canonical schema no longer rejects plaintext rows.
- The `e2ee_enabled` status columns and the RPC live in
  `supabase/migrations/20261017080000_e2ee_default_enabled.sql`.
