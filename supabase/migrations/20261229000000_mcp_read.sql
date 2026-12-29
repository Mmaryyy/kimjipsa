begin;

create role kimjipsa_mcp_reader nologin noinherit nobypassrls;
grant kimjipsa_mcp_reader to current_user;
grant usage, create on schema public, private to kimjipsa_mcp_reader;

create table private.mcp_read_keys (
  user_id uuid primary key references public.users(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  key_hash bytea not null unique check (octet_length(key_hash) = 32),
  revoked_at timestamptz,
  window_started_at timestamptz not null default '-infinity',
  requests integer not null default 0
);
revoke all on private.mcp_read_keys from public, anon, authenticated;
grant select, update (window_started_at, requests) on private.mcp_read_keys to kimjipsa_mcp_reader;

grant select (user_id, family_id) on public.memberships to kimjipsa_mcp_reader;
grant select (id, family_id, owner_id, visibility, title, due_on, completed_at)
  on public.todos to kimjipsa_mcp_reader;
grant select (id, family_id, name, quantity, unit_id, is_checked, purchased_at)
  on public.cart_items to kimjipsa_mcp_reader;
grant select (id, family_id, name) on public.units to kimjipsa_mcp_reader;

-- This NOLOGIN role is used only by the fixed SQL below. The caller has no auth.uid().
create policy mcp_read_memberships on public.memberships for select to kimjipsa_mcp_reader using (true);
create policy mcp_read_todos on public.todos for select to kimjipsa_mcp_reader using (true);
create policy mcp_read_cart on public.cart_items for select to kimjipsa_mcp_reader using (purchased_at is null);
create policy mcp_read_units on public.units for select to kimjipsa_mcp_reader using (true);

set local role kimjipsa_mcp_reader;

create function private.mcp_read_context(secret text, page_size integer)
returns table (status text, user_id uuid, family_id uuid)
language plpgsql volatile set search_path = '' as $$
declare
  key_digest bytea;
  reader private.mcp_read_keys%rowtype;
  current_window timestamptz := date_trunc('minute', statement_timestamp());
begin
  if secret is null or octet_length(secret) <> 64 or secret !~ '^[0-9a-f]{64}$' then
    return query select 'denied'::text, null::uuid, null::uuid;
    return;
  end if;

  key_digest := sha256(convert_to(secret, 'UTF8'));
  select k.* into reader
  from private.mcp_read_keys k
  where k.key_hash = key_digest and k.revoked_at is null
    and exists (
      select 1 from public.memberships m
      where m.user_id = k.user_id and m.family_id = k.family_id
    );
  if not found then
    return query select 'denied'::text, null::uuid, null::uuid;
    return;
  end if;
  if page_size is null or page_size < 0 or page_size > 50 then
    return query select 'invalid'::text, null::uuid, null::uuid;
    return;
  end if;
  if page_size = 0 and reader.window_started_at >= current_window and reader.requests >= 60 then
    return query select 'limited'::text, null::uuid, null::uuid;
    return;
  end if;
  if page_size > 0 then
    update private.mcp_read_keys k
    set window_started_at = greatest(k.window_started_at, current_window),
        requests = case when k.window_started_at < current_window then 1 else k.requests + 1 end
    where k.key_hash = key_digest and k.revoked_at is null
      and (k.window_started_at < current_window or k.requests < 60);
    if not found then
      return query select
        case when exists (
          select 1 from private.mcp_read_keys k where k.key_hash = key_digest and k.revoked_at is null
        ) then 'limited' else 'denied' end, null::uuid, null::uuid;
      return;
    end if;
  end if;
  return query select 'ok'::text, reader.user_id, reader.family_id;
end;
$$;

revoke all on function private.mcp_read_context(text, integer) from public, anon, authenticated;

create function public.mcp_list_todos(secret text, page_size integer default 20, after_id uuid default null)
returns jsonb
language sql volatile security definer set search_path = '' as $$
  with reader as materialized (select * from private.mcp_read_context(secret, page_size)),
  page as materialized (
    select t.id, t.title, t.due_on, t.visibility, t.completed_at is not null as completed
    from public.todos t cross join reader r
    where r.status = 'ok' and page_size > 0 and t.family_id = r.family_id
      and (t.visibility = 'shared' or t.owner_id = r.user_id)
      and (after_id is null or t.id > after_id)
    order by t.id limit greatest(0, least(page_size, 50)) + 1
  ),
  visible as (select * from page order by id limit greatest(0, least(page_size, 50)))
  select case when r.status <> 'ok' then jsonb_build_object('status', r.status)
    else jsonb_build_object('status', 'ok',
      'items', coalesce((select jsonb_agg(to_jsonb(v) - 'id' order by v.id) from visible v), '[]'::jsonb),
      'nextCursor', case when (select count(*) from page) > page_size
        then (select id from visible order by id desc limit 1) end)
  end from reader r;
$$;

create function public.mcp_list_shopping_items(secret text, page_size integer default 20, after_id uuid default null)
returns jsonb
language sql volatile security definer set search_path = '' as $$
  with reader as materialized (select * from private.mcp_read_context(secret, page_size)),
  page as materialized (
    select c.id, c.name, c.quantity, u.name as unit, c.is_checked
    from public.cart_items c cross join reader r
    left join public.units u on u.id = c.unit_id and u.family_id = c.family_id
    where r.status = 'ok' and page_size > 0 and c.family_id = r.family_id
      and c.purchased_at is null and (after_id is null or c.id > after_id)
    order by c.id limit greatest(0, least(page_size, 50)) + 1
  ),
  visible as (select * from page order by id limit greatest(0, least(page_size, 50)))
  select case when r.status <> 'ok' then jsonb_build_object('status', r.status)
    else jsonb_build_object('status', 'ok',
      'items', coalesce((select jsonb_agg(to_jsonb(v) - 'id' order by v.id) from visible v), '[]'::jsonb),
      'nextCursor', case when (select count(*) from page) > page_size
        then (select id from visible order by id desc limit 1) end)
  end from reader r;
$$;

revoke all on function public.mcp_list_todos(text, integer, uuid),
  public.mcp_list_shopping_items(text, integer, uuid) from public, anon, authenticated;
grant execute on function public.mcp_list_todos(text, integer, uuid),
  public.mcp_list_shopping_items(text, integer, uuid) to anon;

reset role;
revoke create on schema public, private from kimjipsa_mcp_reader;
revoke kimjipsa_mcp_reader from current_user;

commit;
