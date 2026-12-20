-- Exposes each member's auto-detected country through the directory resolver so
-- it can be shown publicly, e.g. the country flag beside a feed post or comment.
--
-- The members table keeps its read-your-own-row policy; only this server-owned
-- security-definer RPC widens visibility, exactly like the existing name/avatar
-- exposure, so no other column leaks.

drop function if exists public.list_member_profiles(uuid[]);

create or replace function public.list_member_profiles(p_ids uuid[])
returns table (
  id uuid,
  member_id text,
  full_name text,
  first_name text,
  last_name text,
  avatar_url text,
  country text,
  online boolean,
  last_seen timestamptz
)
language sql stable security definer set search_path = public as $$
  select m.id, m.member_id, m.full_name, m.first_name, m.last_name, m.avatar_url,
         m.country, m.online, m.last_seen
  from public.members m
  where m.id = any(coalesce(p_ids, array[]::uuid[]))
  limit 500
$$;
revoke execute on function public.list_member_profiles(uuid[]) from public, anon;
grant execute on function public.list_member_profiles(uuid[]) to authenticated, service_role;

notify pgrst, 'reload schema';
