-- Keep every feed reaction inside the shared emoji set.
--
-- Reactions are validated by the app against src/lib/emoji.js, but the
-- feed_reactions and feed_comment_reactions tables accepted any text. Rows
-- written before that guard existed — or by any other client — could therefore
-- hold an emoji the shared picker can never produce, and the feed would render
-- it. This migration makes the reaction set consistent for every post:
--
--   1. removes stray rows, so every existing post — historical and live — is
--      immediately consistent with no manual intervention, and
--   2. enforces the set with a CHECK constraint on both tables, so every future
--      reaction write is validated by the database itself, not only by the
--      client.
--
-- The canonical list is defined once, inside public.is_feed_reaction(), and
-- reused by the repair and the constraints. tests/emoji.test.mjs fails if it
-- ever drifts from src/lib/emoji.js (the single source of truth). Idempotent:
-- the deletes are harmless on a clean table and each constraint is only added
-- when absent.

-- A pure predicate: is `p_reaction` one of the emojis the shared picker can
-- produce? IMMUTABLE and side-effect free, so it is valid in a CHECK constraint.
-- It is intentionally left executable by PUBLIC: a CHECK constraint is evaluated
-- with the privileges of the user running the insert/update, which for the feed
-- is the authenticated member, so revoking EXECUTE would break valid writes.
create or replace function public.is_feed_reaction(p_reaction text)
returns boolean
language sql
immutable
as $$
  select p_reaction = any (array[
    '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '😊', '😇', '🙂', '🙃', '😉', '😌',
    '😍', '🥰', '😘', '😗', '😙', '😚', '😋', '😛', '😝', '😜', '🤪', '🤨', '🧐', '🤓',
    '😎', '🥸', '🤩', '🥳', '😏', '😒', '😞', '😔', '😟', '😕', '🙁', '☹️', '😣', '😖',
    '😫', '😩', '🥺', '😢', '😭', '😤', '😠', '😡', '😮',
    '👍', '👎', '👊', '✊', '🤛', '🤜', '🤞', '✌️', '🤟', '🤘', '👌', '🤌', '🤏', '👈',
    '👉', '👆', '👇', '☝️', '✋', '🤚', '🖐️', '🖖', '👋', '🤙', '💪', '🙏', '🤝', '👏',
    '🙌', '🫶',
    '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❤️‍🔥', '❤️‍🩹', '❣️', '💕',
    '💞', '💓', '💗', '💖', '💘', '💝',
    '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸',
    '🐵', '🐔', '🐧', '🐦', '🦆', '🦅', '🦉', '🦋', '🐝', '🐛', '🐌',
    '🍏', '🍎', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🫐', '🍔', '🍟', '🍕', '🥪',
    '🌮', '🍩', '🍪', '🎂', '🍰', '🥤',
    '🔥', '💡', '🕯️', '🔦', '🔔', '🔕', '🎵', '🎶', '🎧', '🎨', '🎮', '🎯', '🔮', '🎈',
    '🎉', '🎊', '🎁', '🎀'
  ]);
$$;

-- 1. Repair historical and live rows. A reaction is a single stored value, so
--    removing the row is the exact inverse of the invalid write; the member can
--    simply react again with an emoji the picker offers.
delete from public.feed_reactions
 where not public.is_feed_reaction(reaction);

delete from public.feed_comment_reactions
 where not public.is_feed_reaction(reaction);

-- 2. Enforce the shared set on every future write. Postgres has no
--    `add constraint if not exists`, so each DO block guards idempotency.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'feed_reactions_reaction_allowed'
      and conrelid = 'public.feed_reactions'::regclass
  ) then
    alter table public.feed_reactions
      add constraint feed_reactions_reaction_allowed
      check (public.is_feed_reaction(reaction));
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'feed_comment_reactions_reaction_allowed'
      and conrelid = 'public.feed_comment_reactions'::regclass
  ) then
    alter table public.feed_comment_reactions
      add constraint feed_comment_reactions_reaction_allowed
      check (public.is_feed_reaction(reaction));
  end if;
end $$;
