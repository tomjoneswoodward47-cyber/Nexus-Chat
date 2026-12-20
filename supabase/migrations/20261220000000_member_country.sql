-- Adds an auto-detected country to each member profile.
--
-- The country is captured at sign-up into auth.users.raw_user_meta_data->>'country'
-- (the Vercel sign-up handler geolocates the request IP and prefers it; the
-- browser locale is only a fallback). This migration mirrors it onto the members
-- table and locks it: a member's country is a read-only attribute, so
-- protect_member_fields() restores the stored value on every authenticated
-- update, exactly like member_id, email and email_verified.

alter table public.members add column if not exists country text;

create or replace function public.protect_member_fields() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' then
    new.member_id := old.member_id; new.email := old.email;
    new.email_verified := old.email_verified; new.auth_user_id := old.auth_user_id;
    new.country := old.country;
  end if;
  return new;
end $$;

create or replace function public.handle_new_member() returns trigger language plpgsql security definer set search_path = public as $$
declare
  mid text := coalesce(nullif(new.raw_user_meta_data->>'member_id',''), '10' || lpad((floor(random()*100000000))::text, 8, '0'));
  ctry text := nullif(upper(trim(coalesce(new.raw_user_meta_data->>'country',''))), '');
begin
  insert into public.members (id, auth_user_id, member_id, first_name, last_name, full_name, email, email_verified, country)
  values (new.id, new.id, mid, new.raw_user_meta_data->>'first_name', new.raw_user_meta_data->>'last_name',
    nullif(trim(coalesce(new.raw_user_meta_data->>'first_name','') || ' ' || coalesce(new.raw_user_meta_data->>'last_name','')), ''),
    lower(new.email), new.email_confirmed_at is not null, ctry)
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_member() from public, anon, authenticated;

-- Backfill accounts created before this migration when a country hint exists.
update public.members m
set country = upper(trim(u.raw_user_meta_data->>'country'))
from auth.users u
where m.id = u.id
  and m.country is null
  and nullif(trim(u.raw_user_meta_data->>'country'), '') is not null;

notify pgrst, 'reload schema';
