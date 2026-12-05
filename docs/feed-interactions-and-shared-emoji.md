# Feed post interactions and the shared emoji system

Every feed post — whether it comes from the live Supabase feed or the built-in
sample feed — supports the same three core actions: **commenting**, **sharing**
and **reacting**. The emoji assets behind reactions and the reaction picker are
defined once in `src/lib/emoji.js` and reused, unchanged, by both the feed and
the chat/messaging modules so the two surfaces cannot drift apart.

## 1. Shared emoji system (`src/lib/emoji.js`)

`src/lib/emoji.js` is the single source of truth. It is dependency-free, so the
Node test runner imports it directly and the app imports it anywhere.

| Export | Purpose |
| --- | --- |
| `REACTION_EMOJIS` | The quick-reaction set shown inline before opening the full picker: `['👍','❤️','😂','😮','😢','🙏','🎉','🔥']`. Order is fixed and shared. |
| `EMOJI_CATEGORIES` | The full picker catalogue: `{ name, icon, emojis: [{ char, name }] }` across Smileys, Gestures, Hearts, Animals, Food, Symbols. Each entry carries lower-case search keywords. |
| `EMOJI_PICKER_CONFIG` | Shared sizing/styling tokens — `gridClass`, `emojiTextClass`, `emojiButtonClass`, `quickReactionTextClass`. |
| `searchEmojis(query)` | Keyword search across the catalogue. Returns `null` for an empty query so callers fall back to the active category, matching the picker UI. |
| `emojiCatalog()` | De-duplicated list of every emoji character, used for validation and tests. |

### Consumers (all resolve to the same arrays/objects)

- `src/components/chat/UniversalEmojiPicker.jsx` — the full reaction picker.
  Reads `EMOJI_CATEGORIES`, `EMOJI_PICKER_CONFIG` and `searchEmojis`. Accepts an
  optional `title` (default `"Select Reaction Emoji"`) so the feed and chat can
  label the same component identically.
- `src/components/chat/MessageBubble.jsx` — chat message reactions. The inline
  quick row plus a `+` "More reactions" button that lazily mounts the shared
  picker via `lazy()`/`Suspense`.
- `src/lib/chatProtocol.js` — `export const REACTIONS = REACTION_EMOJIS`. Reaction
  events on the message stream are validated against this set.
- `src/lib/feeds.js` — `export const FEED_REACTION_EMOJIS = REACTION_EMOJIS`.
- `src/data/sampleFeeds.js` — generates sample reactions from the same set.
- `src/pages/FeedsPage.jsx` — post and comment reactions iterate
  `FEED_REACTION_EMOJIS` and use `EMOJI_PICKER_CONFIG.quickReactionTextClass`; the
  full picker is the shared `UniversalEmojiPicker` loaded lazily.

Every quick-reaction emoji is guaranteed to exist in the full catalogue, so an
emoji offered inline is always also reachable from the picker.

> Note: `src/components/chat/EmojiPicker.jsx` (backed by `emoji-mart`) is the
> separate **message composer** emoji inserter. It is not a reaction surface and
> is out of scope for reaction-interface parity.

## 2. Reacting

- **Interface.** Each post and each comment exposes an inline quick-reaction row
  (the shared `REACTION_EMOJIS`) plus a `+` control that opens the full
  `UniversalEmojiPicker`. The same picker, catalogue and sizing are used in chat,
  so the reaction UI is identical across both systems.
- **Counts and status.** Reaction tallies render live from `post.reactions` /
  `comment.reactions`; the viewer's own reaction is highlighted and shown as
  `You: <emoji>`.
- **Toggle semantics.** Choosing the emoji you already reacted with removes it;
  choosing a different emoji switches your reaction. Tallies are pruned to zero
  so a cleared reaction leaves no residue. This matches chat message reactions.
- **Live posts** call `setFeedReaction` / `setFeedCommentReaction`. **Sample
  posts** update local state through the pure helpers (see §5) and persist to
  `localStorage`.

### Reaction consistency for past, live and future posts

A reaction is only meaningful if it is one the shared picker can produce.
`isReactionEmoji(char)` in `src/lib/emoji.js` is the single membership test —
it accepts exactly the full catalogue (`emojiCatalog()`), of which
`REACTION_EMOJIS` is a subset. The same rule is applied at every layer so a
stray value can never be shown or stored, whatever a post's age:

| Layer | Coverage | Behaviour |
| --- | --- | --- |
| `migrations/20261205000000_feed_reaction_emoji_consistency.sql` | **Past + live posts** | Deletes stray rows from `feed_reactions` and `feed_comment_reactions`, so every existing post is repaired in place with no manual intervention. |
| Same migration (`public.is_feed_reaction` + CHECK) | **Future posts** | Both reaction tables get a `check (public.is_feed_reaction(reaction))` constraint, so the database itself rejects any write outside the shared set. |
| `src/lib/feeds.js` read path | **Live posts** | Stored rows whose reaction fails `isReactionEmoji` are skipped when aggregating, so a live post renders consistently even before the migration runs. |
| `src/lib/feeds.js` write path | **Future posts** | `setFeedReaction` / `setFeedCommentReaction` throw for a reaction outside the set, so the client never attempts an invalid write. |
| `src/lib/sampleFeedInteractions.js` | **Sample posts** | `applyReaction` ignores a stray emoji, matching the live write guard. |

The canonical list is declared once, inside `public.is_feed_reaction()` — an
`IMMUTABLE`, side-effect-free predicate (valid in a CHECK constraint and
reused by the repair). `tests/socialFeed.test.mjs` asserts the SQL list equals
`emojiCatalog()`, and `tests/emoji.test.mjs` asserts `isReactionEmoji` accepts
exactly the catalogue, so the database and `src/lib/emoji.js` cannot drift.


## 3. Commenting

- **Add** a top-level comment or **reply** to any comment; replies nest to any
  depth and are shown inline under their parent with a `Reply (n)` affordance.
- **Edit** an in-place comment; edited comments are flagged with `(edited)`.
- **Delete** removes the comment together with everything nested beneath it.
- **Permissions.**
  - Authors may **edit** and **delete** their own comments.
  - Non-authors may **report** a comment (UGC policy — see AGENTS.md).
  - Admins may **hide**, **remove** and **restore** any comment; a non-active
    comment shows its moderation status.
- **Real-time / persistence.** Live comments arrive through the feed realtime
  subscription and are reloaded after each mutation. Sample comments mutate local
  state and are written back to the persistent sample history.

## 4. Sharing

The share modal (`FeedsPage`) offers several routes and reports success:

- **Copy link** — copies a stable deep link (`<origin>/app/feeds#post-<id>`) and
  confirms with a "Link copied to the clipboard." notice.
- **Native share sheet** — where `navigator.share` exists, opens the OS share
  sheet with the post title, text and link. A dismissed sheet (`AbortError`) is
  ignored; a successful share shows "Shared successfully."
- **Third-party platforms** — `SHARE_PLATFORMS` maps a post's link and text into
  each platform's compose/intent URL (X, Facebook, WhatsApp, Telegram, LinkedIn,
  Reddit, Email). Opening one shows "Opening <platform> to share this post."
- **Send to Nexus contacts** — resolves the contact to a registered account,
  finds or creates the private chat and delivers the post as an end-to-end
  encrypted message, then confirms "Sent to <name>."

All feedback renders in the modal's `role="status"` banner; failures render in a
`role="alert"` banner.

## 5. Sample-feed interaction layer (`src/lib/sampleFeedInteractions.js`)

The sample feed gets the same three actions as the live feed through a fully
pure module (no React, DOM or Supabase). Every function returns a new array
without mutating its input, and only the touched post/comment is cloned, so
untouched items keep their identity and React re-renders efficiently.

| Function | Behaviour |
| --- | --- |
| `applyReaction({ reactions, reactedBy }, userId, emoji)` | Toggles off the same emoji, switches on a new one, prunes zero counts. |
| `setSampleReaction(posts, { postId, userId, emoji })` | Post reaction. |
| `setSampleCommentReaction(posts, { postId, commentId, userId, emoji })` | Comment reaction at any depth. |
| `addSampleComment(posts, { postId, parentId, content, author, now })` | Adds a comment or a nested reply; blank content is ignored. |
| `updateSampleComment(posts, { postId, commentId, content, now })` | Edits text and flags `edited`. |
| `deleteSampleComment(posts, { postId, commentId })` | Deletes the comment and its nested replies. |
| `setSampleCommentStatus(posts, { postId, commentId, status })` | Moderation: `active` / `hidden` / `removed`. |
| `setSamplePostStatus(posts, { postId, status })` | Post moderation. |
| `deleteSamplePost(posts, { postId })` | Removes a post. |

`FeedsPage` branches on `usingSamples`: live posts use the `feeds.js` database
calls, sample posts use these helpers and `applySampleUpdate`, which marks the
list dirty so it is persisted via `writeSampleHistory`
(`nexus.sample-feed-history.v2`).

Persistence is deliberately cheap and bounded:

- The write runs in a debounced effect, **not** inside the state updater (React
  may invoke updaters twice), and rapid interactions coalesce into a single
  storage write. A pending write is flushed on `pagehide` and unmount so a
  reaction made just before leaving is never lost.
- `sampleFeedHistory.js` caps the persisted history at
  `SAMPLE_HISTORY_MAX_POSTS` (`(SAMPLE_FEED_DAYS + SAMPLE_FEED_RECENT_DAYS) *
  SAMPLE_FEED_MAX_PER_DAY`), trimming the oldest posts on write, read and append,
  so localStorage stays bounded instead of growing without limit. The full-year
  baseline the timeframe filters rely on always fits under the ceiling.

## 6. Cross-component consistency guarantees

- One reaction set: `REACTIONS` (chat) and `FEED_REACTION_EMOJIS` (feed) are the
  *same* `REACTION_EMOJIS` reference.
- One picker: chat and feed both mount `UniversalEmojiPicker`, which reads the
  shared catalogue and sizing tokens.
- One catalogue: every reaction emoji is present in `EMOJI_CATEGORIES`, so the
  quick row and the full picker always agree.
- Identical rendering/sizing: reaction emojis use `EMOJI_PICKER_CONFIG` tokens in
  both contexts.

## 7. Tests

Pure modules are testable with Node's runner (no build step):

```
node --test tests/emoji.test.mjs tests/sampleFeedInteractions.test.mjs
```

- `tests/emoji.test.mjs` — asserts the reaction set is a duplicate-free subset of
  the catalogue, that chat/feed resolve to the identical array, that `feeds.js`
  and `sampleFeeds.js` import the shared set (no hard-coded copies), that the
  catalogue is well formed and searchable, that generated sample posts only
  react with shared emojis, that `isReactionEmoji` accepts exactly the catalogue
  and rejects strays, and that `feeds.js` / `sampleFeedInteractions.js` apply the
  read and write guards.
- `tests/socialFeed.test.mjs` — asserts the reaction-consistency migration
  repairs stray rows on both reaction tables, adds both CHECK constraints
  idempotently, is mirrored by `docs/supabase-schema.sql`, and that the SQL
  reaction list equals `emojiCatalog()` (the drift guard).
- `tests/sampleFeedInteractions.test.mjs` — covers reaction toggling, nested
  comment add/edit/delete, comment and post moderation, and immutability.

### Authenticated end-to-end suite (`scripts/feed-interactions-e2e.mjs`)

The responsive audit (`scripts/responsive-audit.mjs`) only reaches public routes.
The feed's interactive surfaces sit behind `ProtectedRoute`, so they are driven
by a real signed-in browser session instead:

```
npm run e2e:feed
```

It serves the built `dist/` (or an existing server via `E2E_BASE_URL`) and runs
the member scenario across mobile-390, tablet-834 and desktop-1440: sign in,
open the feed, react with a quick reaction and switch through the shared picker,
add/edit/reply to/delete a comment, assert the member permission model (own
comment offers Edit/Delete and never Report, and no admin moderation controls
appear), then copy the share link and launch every third-party share
destination. An opt-in admin pass (`E2E_ADMIN_EMAIL`/`E2E_ADMIN_PASSWORD`, plus
`E2E_ADMIN_TOTP_SECRET` for the authenticator step) verifies the admin sees the
moderation controls.

It is credential-gated and fails safe: without demo credentials
(`E2E_EMAIL`/`E2E_PASSWORD` or the gitignored `.demo-accounts.local.json` created
by `node scripts/create-demo-accounts.mjs`) the whole run reports SKIPPED and
exits 0, so a pipeline that cannot authenticate is never blocked.

Full checks before shipping:

```
npm run lint
node --test "tests/*.test.mjs"
npm run build
npm run e2e:feed
```
