alter table public.members
  add column if not exists online boolean not null default false,
  add column if not exists last_seen timestamptz;

create or replace function public.heartbeat_member_presence(p_online boolean default true)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.members
  set online = coalesce(p_online, true),
      last_seen = case
        when coalesce(p_online, true) then now()
        else coalesce(last_seen, now())
      end
  where id = auth.uid();
end;
$$;

revoke execute on function public.heartbeat_member_presence(boolean) from public, anon;
grant execute on function public.heartbeat_member_presence(boolean) to authenticated, service_role;

create or replace function public.list_member_profiles(p_ids uuid[])
returns table (
  id uuid,
  member_id text,
  full_name text,
  first_name text,
  last_name text,
  avatar_url text,
  online boolean,
  last_seen timestamptz
)
language sql stable security definer set search_path = public as $$
  select m.id, m.member_id, m.full_name, m.first_name, m.last_name, m.avatar_url,
         m.online, m.last_seen
  from public.members m
  where m.id = any(coalesce(p_ids, array[]::uuid[]))
  limit 500
$$;
revoke execute on function public.list_member_profiles(uuid[]) from public, anon;
grant execute on function public.list_member_profiles(uuid[]) to authenticated, service_role;

do $$ begin
  alter publication supabase_realtime add table public.members;
exception when duplicate_object then null;
end $$;
