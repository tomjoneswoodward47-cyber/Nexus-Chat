-- Admin conversations view. The admin panel's user list links to a per-member
-- conversation history, but the "View own chats" policy on public.chats only
-- grants a member their own threads, so an administrator cannot read another
-- member's conversations from the browser. These SECURITY DEFINER helpers hand
-- back exactly what an administrator needs — the chats a member started, their
-- recipients, a last-message preview and the full history on demand — and every
-- one of them raises unless the caller is an admin, so ordinary members gain
-- nothing. The base-table RLS is left untouched.

-- Supports the per-owner lookup below (and admin filtering by owner generally).
create index if not exists idx_chats_owner_created on public.chats(owner_id, created_at desc);

create or replace function private.admin_member_conversations(_user_id uuid)
returns table(
  chat_id uuid,
  title text,
  chat_type text,
  created_at timestamptz,
  recipient_ids text[],
  recipient_names text[],
  message_count integer,
  last_message_at timestamptz,
  last_preview text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_role(auth.uid(), 'admin') then raise exception 'Admins only'; end if;
  return query
    select c.id,
           c.title,
           c.type,
           c.created_at,
           coalesce(rec.ids, '{}'::text[]),
           coalesce(rec.names, '{}'::text[]),
           coalesce(agg.message_count, 0),
           agg.last_message_at,
           agg.last_preview
      from public.chats c
      left join lateral (
        select array_agg(m.member_id order by m.member_id) as ids,
               array_agg(coalesce(nullif(m.full_name, ''), m.member_id) order by m.member_id) as names
          from public.chat_members cm
          join public.members m on m.id = cm.profile_id
         where cm.chat_id = c.id
           and cm.profile_id <> _user_id
      ) rec on true
      left join lateral (
        select count(*)::integer as message_count,
               max(msg.created_at) as last_message_at,
               (array_agg(left(coalesce(msg.content, ''), 160) order by msg.created_at desc))[1] as last_preview
          from public.messages msg
         where msg.chat_id = c.id
      ) agg on true
     where c.owner_id = _user_id
     order by c.created_at desc;
end $$;

-- The full chronological history of one conversation, resolved only when an
-- administrator expands an entry. Capped so a very large thread cannot return an
-- unbounded payload.
create or replace function private.admin_chat_messages(_chat_id uuid)
returns table(
  message_id uuid,
  sender_id uuid,
  sender_member_id text,
  sender_name text,
  message_type text,
  content text,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_role(auth.uid(), 'admin') then raise exception 'Admins only'; end if;
  return query
    select m.id,
           m.sender_id,
           s.member_id,
           coalesce(nullif(s.full_name, ''), s.member_id, 'Member'),
           m.type,
           left(m.content, 2000),
           m.created_at
      from public.messages m
      left join public.members s on s.id = m.sender_id
     where m.chat_id = _chat_id
     order by m.created_at asc
     limit 1000;
end $$;

grant usage on schema private to authenticated;
revoke all on function private.admin_member_conversations(uuid), private.admin_chat_messages(uuid)
  from public, anon;
grant execute on function private.admin_member_conversations(uuid), private.admin_chat_messages(uuid)
  to authenticated;

create or replace function public.admin_member_conversations(_user_id uuid)
returns table(
  chat_id uuid,
  title text,
  chat_type text,
  created_at timestamptz,
  recipient_ids text[],
  recipient_names text[],
  message_count integer,
  last_message_at timestamptz,
  last_preview text
)
language sql stable set search_path = public as $$
  select * from private.admin_member_conversations(_user_id)
$$;

create or replace function public.admin_chat_messages(_chat_id uuid)
returns table(
  message_id uuid,
  sender_id uuid,
  sender_member_id text,
  sender_name text,
  message_type text,
  content text,
  created_at timestamptz
)
language sql stable set search_path = public as $$
  select * from private.admin_chat_messages(_chat_id)
$$;

revoke all on function public.admin_member_conversations(uuid), public.admin_chat_messages(uuid)
  from public, anon;
grant execute on function public.admin_member_conversations(uuid), public.admin_chat_messages(uuid)
  to authenticated;

-- PostgREST resolves `supabase.rpc('admin_member_conversations')` through its own
-- schema cache. When the function is created on a database that is already
-- serving traffic, that cache can still hold the pre-migration schema and the
-- call fails with "Could not find the function public.admin_member_conversations
-- (_user_id) in the schema cache" (PGRST202) even though the function exists.
-- Asking PostgREST to reload keeps the cache in step with this DDL so the admin
-- conversations view works the moment the migration is applied.
notify pgrst, 'reload schema';
