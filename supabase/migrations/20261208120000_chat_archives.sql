-- Per-user archive state for conversations. Archiving is a per-viewer action:
-- each participant keeps their own archive row, so one person archiving a thread
-- never hides it from the other. Kept separate from chat_members so membership
-- semantics (and its RLS) stay unchanged, and so the archive carries its own
-- timestamp for date-based sorting and retention.
create table if not exists public.chat_archives (
  profile_id uuid not null,
  chat_id uuid not null references public.chats(id) on delete cascade,
  archived_at timestamptz not null default now(),
  primary key (profile_id, chat_id)
);
-- Suits the two reads the app makes: "which chats are archived for me" and the
-- date-sorted archive list, both scoped to the caller.
create index if not exists idx_chat_archives_profile on public.chat_archives(profile_id, archived_at desc);
grant select, insert, update, delete on public.chat_archives to authenticated;
grant all on public.chat_archives to service_role;
alter table public.chat_archives enable row level security;

-- A viewer may only ever read or change their own archive rows. The USING and
-- WITH CHECK clauses both pin profile_id to the caller, so a client cannot read
-- or write an archive on someone else's behalf even by crafting the request.
drop policy if exists "Own archives" on public.chat_archives;
create policy "Own archives" on public.chat_archives for all to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());
