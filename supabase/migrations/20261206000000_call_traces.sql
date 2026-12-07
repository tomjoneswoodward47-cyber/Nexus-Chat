-- Durable end-to-end call traces.
--
-- One row per call session, keyed on (user_id, call_id). The client keeps the
-- ordered lifecycle/quality event timeline in a local ring buffer while a call
-- runs (or while the device is offline) and upserts the whole document here as
-- connectivity allows, so a call's timeline survives a backgrounded or
-- terminated app and is never uploaded twice. `events` is the append-only event
-- array; the scalar columns are denormalized summaries for querying.
--
-- Privacy: peer/chat identifiers arrive as one-way `refHash` references, never
-- raw ids, and no media or SDP is ever stored.
create table if not exists public.call_traces (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  call_id text not null,
  schema_version integer not null default 1,
  direction text not null check (direction in ('incoming', 'outgoing')),
  kind text not null check (kind in ('voice', 'video')),
  peer_ref text,
  chat_id_ref text,
  engine text,
  platform text check (platform in ('web', 'android', 'ios')),
  outcome text,
  started_at timestamptz,
  ended_at timestamptz,
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  event_count integer not null default 0 check (event_count >= 0),
  events jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint call_traces_user_call_unique unique (user_id, call_id)
);
create index if not exists call_traces_user_id_idx
  on public.call_traces (user_id);
create index if not exists call_traces_user_started_idx
  on public.call_traces (user_id, started_at desc);
alter table public.call_traces enable row level security;
revoke all on public.call_traces from public, anon;
grant select, insert, update, delete on public.call_traces to authenticated;
grant select, delete on public.call_traces to service_role;
drop policy if exists "Users manage their own call traces" on public.call_traces;
create policy "Users manage their own call traces"
  on public.call_traces
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop trigger if exists trg_call_traces_updated on public.call_traces;
create trigger trg_call_traces_updated before update on public.call_traces
  for each row execute function public.update_updated_at_column();
