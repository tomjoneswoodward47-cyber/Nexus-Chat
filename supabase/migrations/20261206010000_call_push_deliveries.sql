-- 20261206010000_call_push_deliveries.sql
-- Delivery tracking (and offline queue) for incoming-call push notifications.
--
-- One row is written per device on every call-push attempt. A row whose status
-- is 'queued' means no provider was available at send time (unconfigured
-- provider, unknown platform) and a retry job should attempt it again; 'sent'
-- means the provider accepted the message; 'failed' records a provider error.
--
-- The table is server-only: it is written and read with the service-role key and
-- exposes no RLS policy, so browser roles can neither read nor forge delivery
-- records, and the service-role key never proxies user data through a policy.
create table if not exists public.call_push_deliveries (
  id uuid primary key default gen_random_uuid(),
  call_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  from_user_id uuid references auth.users(id) on delete set null,
  platform text,
  status text not null check (status in ('queued', 'sent', 'failed')),
  attempts integer not null default 1,
  provider_id text,
  http_status integer,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists call_push_deliveries_user_idx
  on public.call_push_deliveries (user_id, created_at desc);
create index if not exists call_push_deliveries_call_idx
  on public.call_push_deliveries (call_id);
-- Partial index so the retry job only scans the rows it can act on.
create index if not exists call_push_deliveries_queued_idx
  on public.call_push_deliveries (created_at)
  where status = 'queued';
alter table public.call_push_deliveries enable row level security;
revoke all on public.call_push_deliveries from public, anon, authenticated;
grant all on public.call_push_deliveries to service_role;
drop trigger if exists trg_call_push_deliveries_updated on public.call_push_deliveries;
create trigger trg_call_push_deliveries_updated before update on public.call_push_deliveries
  for each row execute function public.update_updated_at_column();
