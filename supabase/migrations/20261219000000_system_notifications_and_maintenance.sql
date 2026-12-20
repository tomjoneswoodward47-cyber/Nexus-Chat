-- System notifications and application maintenance mode. Idempotent forward
-- migration.
--
-- Two operator-facing features land here:
--   1. System notifications — admin-authored, app-wide announcements (app
--      version updates, planned maintenance, security notices). Members read
--      published items and keep their own read state so the app can badge what
--      is new.
--   2. Application maintenance mode — an operator can take the app offline for
--      everyone (a global switch stored in app_settings) or for named members
--      (rows in maintenance_targets) while they work on the tree. Admins keep
--      access so they can lift the lock again.

-- 1. System notifications ----------------------------------------------------

create table if not exists public.system_notifications (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 160),
  body text not null default '' check (char_length(body) <= 6000),
  category text not null default 'announcement'
    check (category in ('announcement', 'update', 'maintenance', 'security', 'general')),
  level text not null default 'info'
    check (level in ('info', 'success', 'warning', 'critical')),
  cta_label text not null default '' check (char_length(cta_label) <= 80),
  cta_url text not null default '' check (char_length(cta_url) <= 500),
  is_published boolean not null default true,
  published_at timestamptz not null default now(),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_system_notifications_published
  on public.system_notifications(is_published, published_at desc);

create table if not exists public.system_notification_reads (
  notification_id uuid not null references public.system_notifications(id) on delete cascade,
  user_id uuid not null,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);
create index if not exists idx_system_notification_reads_user
  on public.system_notification_reads(user_id);

-- 2. Application settings (key/value) ----------------------------------------
-- A single extensible store for app-wide flags. Only the app reads the
-- 'maintenance' key; every other key stays admin-only through RLS below.

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

-- Seed the maintenance row so the client gate always has something to read and
-- the JSON shape is self-documenting.
insert into public.app_settings (key, value)
values (
  'maintenance',
  '{"enabled": false, "title": "", "message": "", "eta": ""}'::jsonb
)
on conflict (key) do nothing;

-- 3. Per-member maintenance targets ------------------------------------------

create table if not exists public.maintenance_targets (
  user_id uuid primary key,
  reason text not null default '' check (char_length(reason) <= 500),
  created_by uuid,
  created_at timestamptz not null default now()
);

-- Grants ---------------------------------------------------------------------

grant select, insert, update, delete on public.system_notifications to authenticated;
grant select, insert, delete on public.system_notification_reads to authenticated;
grant select, insert, update on public.app_settings to authenticated;
grant select, insert, delete on public.maintenance_targets to authenticated;
grant all on public.system_notifications, public.system_notification_reads,
  public.app_settings, public.maintenance_targets to service_role;

-- RLS ------------------------------------------------------------------------

alter table public.system_notifications enable row level security;
alter table public.system_notification_reads enable row level security;
alter table public.app_settings enable row level security;
alter table public.maintenance_targets enable row level security;

drop trigger if exists trg_system_notifications_updated on public.system_notifications;
create trigger trg_system_notifications_updated before update on public.system_notifications
  for each row execute function public.update_updated_at_column();

-- Notifications: members read published items; admins read and write everything.
drop policy if exists "Read published system notifications" on public.system_notifications;
create policy "Read published system notifications" on public.system_notifications for select to authenticated
  using (is_published = true or public.has_role(auth.uid(), 'admin'));
drop policy if exists "Admins create system notifications" on public.system_notifications;
create policy "Admins create system notifications" on public.system_notifications for insert to authenticated
  with check (public.has_role(auth.uid(), 'admin'));
drop policy if exists "Admins update system notifications" on public.system_notifications;
create policy "Admins update system notifications" on public.system_notifications for update to authenticated
  using (public.has_role(auth.uid(), 'admin'))
  with check (public.has_role(auth.uid(), 'admin'));
drop policy if exists "Admins delete system notifications" on public.system_notifications;
create policy "Admins delete system notifications" on public.system_notifications for delete to authenticated
  using (public.has_role(auth.uid(), 'admin'));

-- Read state: each member owns their own rows.
drop policy if exists "Read own notification reads" on public.system_notification_reads;
create policy "Read own notification reads" on public.system_notification_reads for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "Create own notification reads" on public.system_notification_reads;
create policy "Create own notification reads" on public.system_notification_reads for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "Delete own notification reads" on public.system_notification_reads;
create policy "Delete own notification reads" on public.system_notification_reads for delete to authenticated
  using (user_id = auth.uid());

-- Settings: members may read the public 'maintenance' key; admins own all keys.
drop policy if exists "Read maintenance setting" on public.app_settings;
create policy "Read maintenance setting" on public.app_settings for select to authenticated
  using (key = 'maintenance' or public.has_role(auth.uid(), 'admin'));
drop policy if exists "Admins insert settings" on public.app_settings;
create policy "Admins insert settings" on public.app_settings for insert to authenticated
  with check (public.has_role(auth.uid(), 'admin'));
drop policy if exists "Admins update settings" on public.app_settings;
create policy "Admins update settings" on public.app_settings for update to authenticated
  using (public.has_role(auth.uid(), 'admin'))
  with check (public.has_role(auth.uid(), 'admin'));

-- Maintenance targets: a member may read their own lock; admins manage all.
drop policy if exists "Read own maintenance target" on public.maintenance_targets;
create policy "Read own maintenance target" on public.maintenance_targets for select to authenticated
  using (user_id = auth.uid() or public.has_role(auth.uid(), 'admin'));
drop policy if exists "Admins create maintenance targets" on public.maintenance_targets;
create policy "Admins create maintenance targets" on public.maintenance_targets for insert to authenticated
  with check (public.has_role(auth.uid(), 'admin'));
drop policy if exists "Admins delete maintenance targets" on public.maintenance_targets;
create policy "Admins delete maintenance targets" on public.maintenance_targets for delete to authenticated
  using (public.has_role(auth.uid(), 'admin'));

-- Live updates: a member's gate flips the moment an operator changes state.
do $$ begin alter publication supabase_realtime add table public.system_notifications; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.system_notification_reads; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.app_settings; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.maintenance_targets; exception when others then null; end $$;

notify pgrst, 'reload schema';
