# Live smoke test — Nexus Chat

**Run at:** 2026-12-02T05:54:08.488Z
**App origin:** https://www.nexus-chat-world.com
**Supabase project:** https://vitmhynebbaiahayylid.supabase.co
**Code source:** auth_email_codes store (mailbox-free)

**Result:** all checks passed · 26 passed · 0 skipped

| Status | Check | Detail |
| --- | --- | --- |
| PASS | Signup accepted | POST action=signup -> 200 |
| PASS | Signup created an account | member 18859828… provisioned |
| PASS | Wrong code rejected | POST action=verify -> 400 invalid_code |
| PASS | Valid code accepted once | POST action=verify -> 200 (session issued) |
| PASS | Reused code rejected | POST action=verify -> 400 invalid_code |
| PASS | Session survives reload | getUser -> 18859828… |
| PASS | Sign out clears the session | getSession -> null |
| PASS | Recovery code requested | POST action=recovery -> 200 |
| PASS | Recovery code accepted | POST action=verify -> 200 (session issued) |
| PASS | Password updated | updateUser -> 200 |
| PASS | New password signs in | signInWithPassword -> 200 |
| PASS | Account deleted | POST /functions/v1/delete-account -> 200 |
| PASS | Deleted account is gone | getUserById(18859828…) -> not found |
| PASS | Both accounts publish keys | publish_e2ee_public_key -> 200 x2 |
| PASS | Encrypted chat created | chat c2fe3c2c… with two members |
| PASS | Peer keys resolved | list_chat_public_keys returned the other participant key |
| PASS | Encrypted text sent | message 384a7f26… stored as ciphertext |
| PASS | Encrypted reply sent | message d8f9c6d8… stored as ciphertext |
| PASS | Reaction sent | reaction on 384a7f26… |
| PASS | Attachment sent | object 74741035… attached |
| PASS | Peer decrypts text and reply | both ciphertexts resolved to their plaintext on the peer device |
| PASS | Peer sees the reaction | reaction on 384a7f26… |
| PASS | Peer sees the attachment | file message present with its reference |
| PASS | Non-member cannot read messages | select -> 0 rows |
| PASS | Non-member cannot read peer keys | list_chat_public_keys -> 0 rows |
| PASS | Non-member cannot read the chat file | download -> blocked |

This run writes rows, uploads one object and sends real email codes, which
it reads back from the configured code source. Only provider status codes are
recorded — never codes,
tokens, passwords or full account ids. Accounts and objects created by the
run are removed before it exits. A SKIP means a required input was missing.
