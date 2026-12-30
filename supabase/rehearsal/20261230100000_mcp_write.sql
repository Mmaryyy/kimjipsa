-- One DO statement. Set statement_timeout in the same session before running.
-- Review event and app triggers before setting event_triggers_reviewed to true.
-- pg_cron scheduling is omitted because its sequence advancement is irreversible.
do $rehearsal$
declare
  event_triggers_reviewed boolean := false;
  confirmation regprocedure;
  proposal regprocedure;
  role_name text;
  ddl_role_setting text := current_setting('role');
  actor uuid := gen_random_uuid();
  partner uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  hidden uuid := gen_random_uuid();
  foreign_todo uuid := gen_random_uuid();
  foreign_cart uuid := gen_random_uuid();
  batch_cart uuid := gen_random_uuid();
  checked_cart uuid := gen_random_uuid();
  checkout_cart uuid := gen_random_uuid();
  connection_key text := gen_random_uuid()::text;
  session_id uuid := gen_random_uuid();
  fixture_unit uuid;
  fixture_category uuid;
  fixture_location uuid;
  target_id uuid;
  target uuid;
  request_id uuid;
  previous uuid;
  area text;
  operation text;
  target_ref text;
  payload jsonb;
  proposed jsonb;
  preview jsonb;
  result jsonb;
  action integer;
begin
  perform set_config('lock_timeout', '3s', true);
  if exists (
    select 1 from pg_event_trigger e
    join pg_proc p on p.oid = e.evtfoid
    join pg_namespace n on n.oid = p.pronamespace
    where e.evtenabled <> 'D' and (
      not event_triggers_reviewed or not exists (
        select 1 from (values
          ('issue_graphql_placeholder', 'set_graphql_placeholder', 'sql_drop', array['DROP EXTENSION']),
          ('issue_pg_cron_access', 'grant_pg_cron_access', 'ddl_command_end', array['CREATE EXTENSION']),
          ('issue_pg_graphql_access', 'grant_pg_graphql_access', 'ddl_command_end', array['CREATE EXTENSION']),
          ('issue_pg_net_access', 'grant_pg_net_access', 'ddl_command_end', array['CREATE EXTENSION']),
          ('pgrst_ddl_watch', 'pgrst_ddl_watch', 'ddl_command_end', null::text[]),
          ('pgrst_drop_watch', 'pgrst_drop_watch', 'sql_drop', null::text[])
        ) as allowed(trigger_name, function_name, event_name, tags)
        where e.evtname::text = allowed.trigger_name and p.proname::text = allowed.function_name
          and n.nspname = 'extensions' and p.pronargs = 0 and e.evtevent::text = allowed.event_name
          and e.evttags is not distinct from allowed.tags
      )
    )
  ) then
    raise exception 'REHEARSAL_REVIEW_ENABLED_EVENT_TRIGGERS';
  end if;

  if exists (
    with recursive inspected(oid) as (
      select unnest(array['auth.users'::regclass, 'realtime.messages'::regclass,
        'public.users'::regclass, 'public.families'::regclass, 'public.memberships'::regclass,
        'public.todos'::regclass, 'public.cart_items'::regclass, 'public.inventory_items'::regclass,
        'public.inventory_categories'::regclass, 'public.units'::regclass, 'public.locations'::regclass,
        'mcp_oauth_private.allowed_users'::regclass, 'mcp_oauth_private.connections'::regclass]::oid[])
      union select i.inhrelid from pg_inherits i join inspected p on p.oid = i.inhparent
    )
    select 1 from inspected p join pg_attribute a on a.attrelid = p.oid and a.attnum > 0
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where not a.attisdropped and (a.attidentity <> '' or pg_get_expr(d.adbin, d.adrelid) like '%nextval(%')
  ) then
    raise exception 'REHEARSAL_REVIEW_NONTRANSACTIONAL_SEQUENCE_DEFAULTS';
  end if;

  create temporary table mcp_write_baseline on commit drop as
  select oid, pg_get_functiondef(oid) definition, proacl from pg_proc where oid in (
    'public.write_todo(jsonb)'::regprocedure,
    'public.write_cart(jsonb)'::regprocedure,
    'public.undo_cart_restock(uuid)'::regprocedure,
    'mcp_oauth_private.list_todos(text,uuid,integer,uuid)'::regprocedure,
    'mcp_oauth_private.list_shopping(text,uuid,integer,uuid)'::regprocedure
  );

-- APPLY BODY START
create table mcp_oauth_private.write_domains (
  domain text primary key check (domain in ('todo', 'shopping')),
  enabled boolean not null default false,
  secret uuid not null default gen_random_uuid()
);
insert into mcp_oauth_private.write_domains (domain) values ('todo'), ('shopping');

create table mcp_oauth_private.write_grants (
  grant_id text references mcp_oauth_private.connections on delete cascade,
  domain text references mcp_oauth_private.write_domains,
  primary key (grant_id, domain)
);

create table mcp_oauth_private.write_proposals (
  id uuid primary key default gen_random_uuid(),
  proof_key uuid not null default gen_random_uuid(),
  grant_id text not null references mcp_oauth_private.connections on delete cascade,
  domain text not null references mcp_oauth_private.write_domains,
  request_key uuid not null,
  input jsonb,
  command jsonb,
  snapshot jsonb,
  status text not null default 'pending' check (status in ('pending', 'executed', 'cancelled', 'stale', 'expired')),
  expires_at timestamptz not null default (clock_timestamp() + interval '5 minutes'),
  unique (grant_id, domain, request_key)
);
create index on mcp_oauth_private.write_proposals (expires_at);

create function mcp_oauth_private.available_writes()
returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(domain order by domain), '{}') from mcp_oauth_private.write_domains where enabled
$$;

create function mcp_oauth_private.grant_writes(connection_id text, domains text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not domains <@ mcp_oauth_private.available_writes() then raise exception 'write_unavailable'; end if;
  insert into mcp_oauth_private.write_grants (grant_id, domain)
    select connection_id, d from unnest(domains) as d;
end;
$$;

create function mcp_oauth_private.write_access(connection_id text, actor uuid, client text, area text)
returns uuid language sql volatile set search_path = '' as $$
  select c.family_id from mcp_oauth_private.connections c
  join mcp_oauth_private.write_grants g on g.grant_id = c.id
  join mcp_oauth_private.write_domains d on d.domain = g.domain
  where c.id = connection_id and c.user_id = actor and c.client_id = client
    and d.domain = area and d.enabled and c.revoked_at is null and c.expires_at > clock_timestamp()
    and exists (select 1 from mcp_oauth_private.allowed_users a where a.user_id = actor)
    and exists (select 1 from public.memberships m where m.user_id = actor and m.family_id = c.family_id)
  for update of c for share of d
$$;

create function mcp_oauth_private.write_ref(connection_id text, area text, target uuid)
returns text language sql stable set search_path = '' as $$
  select encode(sha256(convert_to(secret::text || ':' || connection_id || ':' || target::text, 'UTF8')), 'hex')
  from mcp_oauth_private.write_domains where domain = area
$$;

create function mcp_oauth_private.write_targets(connection_id text, actor uuid, family uuid, area text)
returns table (id uuid, ref text, label text, details jsonb)
language sql stable set search_path = '' as $$
  select t.id, mcp_oauth_private.write_ref(connection_id, area, t.id), t.title,
    jsonb_build_object('title', t.title, 'due_on', t.due_on, 'visibility', t.visibility,
      'completed', t.completed_at is not null)
  from public.todos t where area = 'todo' and t.family_id = family
    and (t.visibility = 'shared' or t.owner_id = actor)
  union all
  select c.id, mcp_oauth_private.write_ref(connection_id, area, c.id), c.name,
    jsonb_build_object('name', c.name, 'quantity', c.quantity, 'checked', c.is_checked,
      'unit', u.name, 'category', k.name, 'memo', c.memo, 'link_url', c.link_url)
  from public.cart_items c left join public.units u on u.id = c.unit_id and u.family_id = family
    left join public.inventory_categories k on k.id = c.category_id and k.family_id = family
  where area = 'shopping' and c.family_id = family and c.purchased_at is null
$$;

-- Share the existing reader's per-connection counter and minute window.
create function mcp_oauth_private.take_write_budget(connection_id text)
returns boolean language sql volatile set search_path = '' as $$
  with counted as (
    update mcp_oauth_private.connections c set
      requests = case when c.window_started_at < date_trunc('minute', statement_timestamp()) then 1 else c.requests + 1 end,
      window_started_at = date_trunc('minute', statement_timestamp())
    where c.id = connection_id and (c.window_started_at < date_trunc('minute', statement_timestamp()) or c.requests < 60)
    returning 1
  )
  select exists(select 1 from counted)
$$;

create function mcp_oauth_private.find_write_targets(connection_id text, actor uuid, client text, area text, query text, after_ref text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  family uuid := mcp_oauth_private.write_access(connection_id, actor, client, area);
  result jsonb;
begin
  if family is null then return null; end if;
  if not mcp_oauth_private.take_write_budget(connection_id) then return jsonb_build_object('status', 'limited'); end if;
  with page as (
    select ref, details from mcp_oauth_private.write_targets(connection_id, actor, family, area)
    where (after_ref is null or ref > after_ref) and (query = '' or strpos(lower(label), lower(query)) > 0)
    order by ref limit 21
  ), visible as (select * from page order by ref limit 20)
  select jsonb_build_object('items', coalesce(jsonb_agg(details || jsonb_build_object('ref', ref) order by ref), '[]'),
    'nextCursor', case when (select count(*) from page) = 21 then max(ref) end)
    into result from visible;
  if area = 'shopping' then
    result := result || jsonb_build_object('options', jsonb_build_object(
      'units', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) order by u.name), '[]')
        from public.units u where u.family_id = family),
      'categories', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name), '[]')
        from public.inventory_categories c where c.family_id = family),
      'locations', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) order by l.name), '[]')
        from public.locations l where l.family_id = family and l.enabled)
    ));
  end if;
  return result;
end;
$$;

-- The app's existing family locks serialize the snapshots and the domain RPCs.
create function mcp_oauth_private.write_lock(family uuid, area text)
returns void language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(family::text, 8));
  if area = 'shopping' then perform pg_advisory_xact_lock(hashtextextended(family::text, 6)); end if;
end;
$$;

create function mcp_oauth_private.write_snapshot(actor uuid, family uuid, area text, command jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  operation text := command->>'action';
  target uuid := (command->>'id')::uuid;
  item jsonb := command->'item';
  t public.todos;
  todo_undo private.todo_undo;
  c public.cart_items;
  i public.inventory_items;
  entry jsonb;
  ids uuid[];
  snapshots jsonb := '[]';
  visible jsonb := '[]';
  effects jsonb := '[]';
  unit_name text;
  category_name text;
  location_name text;
  previous_location_name text;
  raw jsonb;
  fixed_cart jsonb;
  fixed_stock jsonb;
  deadline timestamptz;
begin
  if area = 'todo' then
    if operation = 'undo' then
      select * into todo_undo from private.todo_undo u where u.actor_id = actor
        and u.family_id = family and (u.snapshot).id = target and u.expires_at > clock_timestamp()
        and ((u.snapshot).visibility = 'shared' or (u.snapshot).owner_id = actor);
      t := todo_undo.snapshot;
      deadline := todo_undo.expires_at;
    elsif target is not null then
      select * into t from public.todos where id = target and family_id = family
        and (visibility = 'shared' or owner_id = actor);
    end if;
    if target is not null and t.id is null then return null; end if;
    if operation = 'save' and target is not null and item->>'visibility' = 'private'
      and t.owner_id is distinct from actor then return null; end if;
    return jsonb_build_object('version', jsonb_build_array(to_jsonb(t), deadline), 'before',
      case when t.id is not null and operation <> 'undo' then jsonb_build_object('제목', t.title, '마감일', t.due_on,
        '공개 범위', case when t.visibility = 'private' then '개인' else '공유' end,
        '완료', t.completed_at is not null) end,
      'after', case operation
        when 'save' then jsonb_build_object('제목', item->>'title', '마감일', item->'due_on',
          '공개 범위', case when item->>'visibility' = 'private' then '개인' else '공유' end)
        when 'set_done' then jsonb_build_object('완료', command->'done')
        when 'undo' then jsonb_build_object('제목', t.title, '마감일', t.due_on,
          '공개 범위', case when t.visibility = 'private' then '개인' else '공유' end,
          '완료', t.completed_at is not null) end);
  end if;

  if operation = 'undo-restock' then
    select cart_before, inventory_before, expires_at into fixed_cart, fixed_stock, deadline
    from private.cart_restock_undo u where u.family_id = family and u.actor_id = actor
      and u.token = (command->>'token')::uuid and u.expires_at > clock_timestamp();
    if not found then return null; end if;
    for c in select current_cart.* from public.cart_items current_cart
      join jsonb_populate_recordset(null::public.cart_items, fixed_cart) previous on previous.id = current_cart.id
      where current_cart.family_id = family and current_cart.purchased_at is not null order by current_cart.id
    loop
      select name into unit_name from public.units where id = c.unit_id and family_id = family;
      visible := visible || jsonb_build_array(jsonb_build_object('품목', c.name, '수량', c.quantity, '단위', unit_name));
      effects := effects || jsonb_build_array(jsonb_build_object('품목', c.name, '결과', '구매 전 장보기로 복구'));
      select * into i from public.inventory_items where id = c.inventory_item_id and family_id = family;
      if found then
        select value into raw from jsonb_array_elements(fixed_stock) where value->>'id' = i.id::text;
        if raw is null or (to_jsonb(i) - array['updated_at']) is distinct from (raw - array['updated_at']) then
          select name into location_name from public.locations where id = i.location_id and family_id = family;
          select name into previous_location_name from public.locations
            where id = (raw->>'location_id')::uuid and family_id = family;
          select name into unit_name from public.units where id = i.unit_id and family_id = family;
          effects := effects || jsonb_build_array(jsonb_build_object('재고 품목', i.name, '단위', unit_name,
            '현재 수량', i.quantity, '복구할 수량', raw->'quantity',
            '현재 상태', i.status, '복구할 상태', raw->'status',
            '현재 보관 장소', location_name, '복구할 보관 장소', previous_location_name,
            '현재 유통기한', i.expires_on, '복구할 유통기한', raw->'expires_on',
            '결과', case when raw is null then '새로 만든 재고 삭제' else '이전 재고로 복구' end));
        end if;
      end if;
    end loop;
    return jsonb_build_object('version', jsonb_build_array(fixed_cart, fixed_stock, deadline),
      'before', visible, 'after', effects);
  end if;

  if operation = 'checkout' then
    select array_agg((value->>'id')::uuid) into ids from jsonb_array_elements(command->'entries');
  elsif operation in ('clear-checked', 'delete-selected') then
    select array_agg(value::uuid) into ids from jsonb_array_elements_text(command->'ids');
  else
    ids := case when target is null then '{}'::uuid[] else array[target] end;
  end if;
  if operation = 'add' and command->>'duplicate' <> 'separate' then
    select id into target from public.cart_items where family_id = family and purchased_at is null
      and private.normalize_cart_name(name) = private.normalize_cart_name(item->>'name') order by id limit 1;
    if target is not null and command->>'duplicate' = 'ask' then return jsonb_build_object('duplicate', true); end if;
    if target is not null then ids := array[target]; end if;
  end if;

  if item is not null then
    select name into unit_name from public.units where family_id = family and id = (item->>'unit_id')::uuid;
    select name into category_name from public.inventory_categories where family_id = family and id = (item->>'category_id')::uuid;
    if (item->>'unit_id' is not null and unit_name is null)
       or (item->>'category_id' is not null and category_name is null)
       or item->>'inventory_item_id' is not null then return null; end if;
    effects := jsonb_build_array(jsonb_build_object('품목', item->>'name', '수량', item->'quantity',
      '단위', unit_name, '분류', category_name, '메모', item->>'memo', '링크', item->>'link_url'));
  elsif operation = 'check' then
    effects := jsonb_build_array(jsonb_build_object('체크', command->'checked'));
  end if;

  foreach target in array ids loop
    select * into c from public.cart_items where id = target and family_id = family and purchased_at is null;
    if not found or (operation in ('checkout', 'clear-checked') and not c.is_checked) then return null; end if;
    select name into unit_name from public.units where family_id = family and id = c.unit_id;
    select name into category_name from public.inventory_categories where family_id = family and id = c.category_id;
    visible := visible || jsonb_build_array(jsonb_build_object('품목', c.name, '수량', c.quantity,
      '단위', unit_name, '분류', category_name, '체크', c.is_checked, '메모', c.memo, '링크', c.link_url));
    snapshots := snapshots || jsonb_build_array(to_jsonb(c));
    if operation = 'add' then
      if c.unit_id is distinct from (item->>'unit_id')::uuid then return null; end if;
      effects := jsonb_build_array(jsonb_build_object('품목', c.name, '단위', unit_name,
        '추가 수량', item->'quantity', '합산 수량', c.quantity + (item->>'quantity')::numeric));
    elsif operation = 'checkout' then
      select value into entry from jsonb_array_elements(command->'entries') where value->>'id' = target::text;
      if entry->'stock' = 'false'::jsonb then
        effects := effects || jsonb_build_array(jsonb_build_object('품목', c.name, '처리', '구매 완료만'));
        continue;
      end if;
      select * into i from public.inventory_items where family_id = family and (id = c.inventory_item_id
        or (c.inventory_item_id is null and private.normalize_cart_name(name) = private.normalize_cart_name(c.name)))
        order by id limit 1;
      select name into unit_name from public.units where family_id = family and id = (entry->>'unit_id')::uuid;
      select name into category_name from public.inventory_categories where family_id = family and id = (entry->>'category_id')::uuid;
      select name into location_name from public.locations where family_id = family and id = (entry->>'location_id')::uuid
        and (enabled or id = i.location_id);
      if unit_name is null or category_name is null or location_name is null or
        (i.mode = 'quantity' and i.unit_id is distinct from (entry->>'unit_id')::uuid) then return null; end if;
      -- Repeated normalized names can change the merge target within one checkout.
      if exists (select 1 from public.cart_items other where other.family_id = family
        and other.id = any(ids) and other.id <> c.id
        and exists (select 1 from jsonb_array_elements(command->'entries') e
          where e->>'id' = other.id::text and e->'stock' is distinct from 'false'::jsonb)
        and (
          private.normalize_cart_name(other.name) = private.normalize_cart_name(c.name)
          or (i.id is not null and other.inventory_item_id = i.id)
          or (i.id is not null and other.inventory_item_id is null
            and private.normalize_cart_name(other.name) = private.normalize_cart_name(i.name)))) then return null; end if;
      select name into previous_location_name from public.locations where id = i.location_id and family_id = family;
      snapshots := snapshots || jsonb_build_array(to_jsonb(i));
      effects := effects || jsonb_build_array(jsonb_build_object('품목', c.name, '재고 품목', coalesce(i.name, c.name),
        '처리', case when i.id is null then '새 재고' else '기존 재고 반영' end,
        '이전 재고 수량', i.quantity, '이전 상태', i.status, '이전 유통기한', i.expires_on,
        '이전 보관 장소', previous_location_name,
        '이후 상태', '충분', '재고에 더할 수량', case when i.mode = 'status' then null else entry->'quantity' end,
        '이후 재고 수량', case when i.mode = 'status' then i.quantity
          else coalesce(i.quantity, 0) + (entry->>'quantity')::numeric end,
        '단위', unit_name, '새 재고 분류', case when i.id is null then category_name end,
        '보관 장소', location_name, '유통기한', entry->'expires_on'));
    end if;
  end loop;
  return jsonb_build_object('version', snapshots, 'before', visible, 'after', effects);
end;
$$;

create function mcp_oauth_private.request_write(connection_id text, actor uuid, client text,
  area text, operation text, request_id uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  active_family uuid;
  proposal mcp_oauth_private.write_proposals;
  saved mcp_oauth_private.write_proposals;
  command jsonb;
  snapshot jsonb;
  target uuid;
  targets uuid[] := '{}';
  entries jsonb := '[]';
  entry jsonb;
  status text;
  token uuid;
  fingerprint jsonb := to_jsonb(encode(sha256(convert_to(
    jsonb_build_array(operation, payload)::text, 'UTF8')), 'hex'));
begin
  if operation is distinct from 'status' then
    select c.family_id into active_family from mcp_oauth_private.connections c
      where c.id = connection_id and c.user_id = actor and c.client_id = client;
    if active_family is null then return null; end if;
    perform mcp_oauth_private.write_lock(active_family, area);
  end if;
  active_family := mcp_oauth_private.write_access(connection_id, actor, client, area);
  if active_family is null then return null; end if;
  if not mcp_oauth_private.take_write_budget(connection_id) then return jsonb_build_object('status', 'limited'); end if;
  if operation = 'status' then
    select * into proposal from mcp_oauth_private.write_proposals p
    where p.id = request_id and p.grant_id = connection_id and p.domain = area;
    if not found then return null; end if;
  else
    if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 8192
      or operation is null or not (
        (area = 'todo' and operation in ('add', 'save', 'set_done', 'delete', 'undo'))
        or (area = 'shopping' and operation in ('add', 'save', 'check', 'delete',
          'checkout', 'clear-checked', 'delete-selected', 'undo-restock'))) then return null; end if;
    select * into proposal from mcp_oauth_private.write_proposals p
    where p.grant_id = connection_id and p.domain = area and p.request_key = request_id;
    if found and proposal.input is distinct from fingerprint then return jsonb_build_object('status', 'conflict'); end if;
    if not found then
      if operation in ('undo', 'undo-restock') then
        select * into saved from mcp_oauth_private.write_proposals p
        where p.id = (payload->>'previous')::uuid and p.grant_id = connection_id and p.domain = area
          and p.status = 'executed' and p.expires_at > clock_timestamp();
        if not found then return null; end if;
        if operation = 'undo' then
          target := (saved.command->>'undo')::uuid;
        else
          token := (saved.command->>'undo')::uuid;
        end if;
        if coalesce(target, token) is null then return null; end if;
      elsif operation in ('save', 'set_done', 'check', 'delete') then
        select t.id into target from mcp_oauth_private.write_targets(connection_id, actor, active_family, area) t where t.ref = payload->>'ref';
        if not found then return null; end if;
      elsif operation in ('checkout', 'clear-checked', 'delete-selected') then
        if jsonb_typeof(payload->'entries') is distinct from 'array'
          or jsonb_array_length(payload->'entries') not between 1 and 20 then return null; end if;
        for entry in select value from jsonb_array_elements(payload->'entries') loop
          select t.id into target from mcp_oauth_private.write_targets(connection_id, actor, active_family, area) t where t.ref = entry->>'ref';
          if not found or target = any(targets) then return null; end if;
          targets := array_append(targets, target);
          entries := entries || jsonb_build_array((entry - 'ref') || jsonb_build_object('id', target));
        end loop;
        target := null;
      end if;

      command := jsonb_strip_nulls(jsonb_build_object('action',
        case when area = 'todo' and operation = 'add' then 'save' else operation end,
        'id', target, 'token', token, 'duplicate', payload->'duplicate',
        'done', payload->'done', 'checked', payload->'checked',
        'ids', case when operation in ('clear-checked', 'delete-selected') then targets end))
        || case when operation in ('add', 'save') then jsonb_build_object('item', payload->'item') else '{}' end
        || case when operation = 'checkout' then jsonb_build_object('entries', entries) else '{}' end;
      snapshot := mcp_oauth_private.write_snapshot(actor, active_family, area, command);
      if snapshot is null then return null; end if;
      if snapshot ? 'duplicate' then return jsonb_build_object('status', 'duplicate'); end if;
      insert into mcp_oauth_private.write_proposals (grant_id, domain, request_key, input, command, snapshot)
      values (connection_id, area, request_id, fingerprint, command, snapshot) returning * into proposal;
    end if;
  end if;
  status := case when proposal.status = 'pending' and proposal.expires_at <= clock_timestamp() then 'expired' else proposal.status end;
  return jsonb_build_object('id', proposal.id, 'status', status,
    'undoAvailable', status = 'executed' and coalesce(proposal.command ? 'undo', false)
      and proposal.expires_at > clock_timestamp()
      and case area
        when 'todo' then exists (select 1 from private.todo_undo u where u.actor_id = actor
          and u.family_id = active_family and (u.snapshot).id = (proposal.command->>'undo')::uuid
          and u.expires_at > clock_timestamp())
        else exists (select 1 from private.cart_restock_undo u where u.actor_id = actor
          and u.family_id = active_family and u.token = (proposal.command->>'undo')::uuid
          and u.expires_at > clock_timestamp())
      end);
end;
$$;

create function public.mcp_write_confirmation(reference uuid, proof text default null, decision text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  session_id text := auth.jwt()->>'session_id';
  proposal mcp_oauth_private.write_proposals;
  connection mcp_oauth_private.connections;
  family uuid;
  expected text;
  snapshot jsonb;
  command jsonb;
  result jsonb;
  undo uuid;
  undone_status text;
begin
  if actor is null or session_id is null or not exists (
    select 1 from public.users u where u.id = actor and u.terms_version = 'beta-2026-11-11'
  ) then return null; end if;
  select p.* into proposal from mcp_oauth_private.write_proposals p
    join mcp_oauth_private.connections c on c.id = p.grant_id
    where p.id = reference and c.user_id = actor;
  if not found then return null; end if;
  select * into connection from mcp_oauth_private.connections where id = proposal.grant_id;
  if decision is null then
    if not exists (select 1 from mcp_oauth_private.write_grants g
      join mcp_oauth_private.write_domains d on d.domain = g.domain and d.enabled
      where g.grant_id = connection.id and g.domain = proposal.domain)
      or connection.revoked_at is not null or connection.expires_at <= clock_timestamp()
      or not exists (select 1 from mcp_oauth_private.allowed_users where user_id = actor)
      or not exists (select 1 from public.memberships m where m.user_id = actor and m.family_id = connection.family_id)
      then return null; end if;
  else
    perform mcp_oauth_private.write_lock(connection.family_id, proposal.domain);
    family := mcp_oauth_private.write_access(connection.id, actor, connection.client_id, proposal.domain);
    if family is null then return null; end if;
    select * into proposal from mcp_oauth_private.write_proposals where id = reference for update;
    if not found then return null; end if;
  end if;

  expected := encode(sha256(convert_to(proposal.proof_key::text || ':' || session_id, 'UTF8')), 'hex');
  if decision is not null and (decision not in ('approve', 'cancel') or proof is distinct from expected) then return null; end if;
  if proposal.status <> 'pending' then return jsonb_build_object('status', proposal.status); end if;
  if proposal.expires_at <= clock_timestamp() then return jsonb_build_object('status', 'expired'); end if;
  if decision is null then
    snapshot := mcp_oauth_private.write_snapshot(actor, connection.family_id, proposal.domain, proposal.command);
    if snapshot is distinct from proposal.snapshot then return jsonb_build_object('status', 'stale'); end if;
    return jsonb_build_object('status', 'pending', 'proof', expected, 'client', connection.client_id,
      'domain', proposal.domain,
      'action', case when proposal.domain = 'todo' and proposal.command->>'action' = 'save'
        and proposal.command->>'id' is null then 'add' else proposal.command->>'action' end,
      'before', proposal.snapshot->'before', 'after', proposal.snapshot->'after');
  end if;

  undone_status := 'cancelled';
  if decision = 'approve' then
    if family is distinct from private.current_family_id() or proposal.expires_at <= clock_timestamp()
      or connection.expires_at <= clock_timestamp() then return null; end if;
    command := proposal.command;
    snapshot := mcp_oauth_private.write_snapshot(actor, family, proposal.domain, command);
    if snapshot is distinct from proposal.snapshot then
      undone_status := 'stale';
    else
      if proposal.domain = 'todo' then
        perform public.write_todo(command);
        if command->>'action' = 'delete' then undo := (command->>'id')::uuid; end if;
      elsif command->>'action' = 'undo-restock' then
        perform public.undo_cart_restock((command->>'token')::uuid);
      else
        -- Existing edits retain their inventory link; the MCP input cannot assign one.
        if command->>'action' = 'save' then
          command := jsonb_set(command, '{item,inventory_item_id}',
            coalesce(proposal.snapshot->'version'->0->'inventory_item_id', 'null'));
        end if;
        result := public.write_cart(command);
        if result ? 'duplicate' then raise exception 'write_conflict'; end if;
        if command->>'action' = 'checkout' then undo := (result->>'undoToken')::uuid; end if;
      end if;
      undone_status := 'executed';
    end if;
  end if;
  update mcp_oauth_private.write_proposals set status = undone_status, snapshot = null,
    command = case when undo is not null then jsonb_build_object('undo', undo) end,
    expires_at = case when undo is not null then clock_timestamp() + interval '30 seconds' else expires_at end
    where id = reference;
  return jsonb_build_object('status', undone_status, 'undoAvailable', undo is not null);
end;
$$;

revoke all on mcp_oauth_private.write_domains, mcp_oauth_private.write_grants,
  mcp_oauth_private.write_proposals from public, anon, authenticated, kimjipsa_mcp_oauth, kimjipsa_mcp_reader;
revoke all on function mcp_oauth_private.available_writes(),
  mcp_oauth_private.grant_writes(text,text[]),
  mcp_oauth_private.write_access(text,uuid,text,text),
  mcp_oauth_private.write_ref(text,text,uuid),
  mcp_oauth_private.take_write_budget(text),
  mcp_oauth_private.write_targets(text,uuid,uuid,text),
  mcp_oauth_private.find_write_targets(text,uuid,text,text,text,text),
  mcp_oauth_private.write_lock(uuid,text),
  mcp_oauth_private.write_snapshot(uuid,uuid,text,jsonb),
  mcp_oauth_private.request_write(text,uuid,text,text,text,uuid,jsonb),
  public.mcp_write_confirmation(uuid,text,text)
  from public, anon, authenticated, kimjipsa_mcp_oauth, kimjipsa_mcp_reader;
grant execute on function mcp_oauth_private.available_writes(),
  mcp_oauth_private.grant_writes(text,text[]),
  mcp_oauth_private.find_write_targets(text,uuid,text,text,text,text),
  mcp_oauth_private.request_write(text,uuid,text,text,text,uuid,jsonb) to kimjipsa_mcp_oauth;
grant execute on function public.mcp_write_confirmation(uuid,text,text) to authenticated;

-- APPLY BODY END

  confirmation := 'public.mcp_write_confirmation(uuid,text,text)'::regprocedure;
  proposal := 'mcp_oauth_private.request_write(text,uuid,text,text,text,uuid,jsonb)'::regprocedure;
  if exists (select 1 from mcp_write_baseline b left join pg_proc p using (oid)
    where p.oid is null or pg_get_functiondef(p.oid) is distinct from b.definition
      or p.proacl is distinct from b.proacl) then
    raise exception 'existing MCP or domain RPC changed';
  end if;
  if mcp_oauth_private.available_writes() <> '{}'::text[] then
    raise exception 'new write domains must default off';
  end if;
  foreach role_name in array array['anon', 'kimjipsa_mcp_oauth', 'kimjipsa_mcp_reader'] loop
    if has_function_privilege(role_name, confirmation, 'execute') then
      raise exception 'unexpected confirmation permission for %', role_name;
    end if;
  end loop;
  foreach role_name in array array['anon', 'authenticated', 'kimjipsa_mcp_reader'] loop
    if has_function_privilege(role_name, proposal, 'execute') then
      raise exception 'unexpected proposal permission for %', role_name;
    end if;
  end loop;
  if not has_function_privilege('authenticated', confirmation, 'execute') or
    not has_function_privilege('kimjipsa_mcp_oauth', proposal, 'execute') or
    has_table_privilege('kimjipsa_mcp_oauth', 'mcp_oauth_private.write_proposals', 'select,insert,update,delete') or
    has_table_privilege('authenticated', 'mcp_oauth_private.write_proposals', 'select,insert,update,delete') then
    raise exception 'unexpected MCP write privileges';
  end if;
  -- Fixture DML only. UUID defaults, transactional app triggers, and no cron scheduling.
  insert into auth.users(id) values (actor), (partner), (outsider);
  insert into public.users(id, provider, provider_user_id, display_name,
    terms_accepted_at, privacy_accepted_at, terms_version)
    select id, 'google', id::text, '시험', now(), now(), 'beta-2026-11-11'
    from unnest(array[actor, partner, outsider]) as id;
  insert into public.families(id, name) values (home, '시험 가정'), (away, '다른 가정');
  insert into public.memberships(user_id, family_id, role)
    values (actor, home, 'admin'), (partner, home, 'member'), (outsider, away, 'admin');
  insert into mcp_oauth_private.allowed_users(user_id) values (actor), (partner), (outsider);
  insert into mcp_oauth_private.connections(id, user_id, family_id, client_id)
    values (connection_key, actor, home, 'fixture-client');
  update mcp_oauth_private.write_domains set enabled = true;
  perform mcp_oauth_private.grant_writes(connection_key, array['todo', 'shopping']);

  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', actor, 'role', 'authenticated', 'session_id', session_id)::text, true);
  insert into public.todos(id, family_id, title, visibility, owner_id)
    values (hidden, home, 'fixture-private-other', 'private', partner),
           (foreign_todo, away, 'fixture-other-family', 'shared', outsider);
  if (mcp_oauth_private.find_write_targets(connection_key, actor, 'fixture-client', 'todo', '', null)->'items')
    is distinct from '[]'::jsonb
    or mcp_oauth_private.request_write(connection_key, outsider, 'fixture-client', 'todo',
      'add', gen_random_uuid(), '{"item":{"title":"foreign","visibility":"shared"}}') is not null then
    raise exception 'REHEARSAL_TODO_VISIBILITY';
  end if;
  foreach target in array array[hidden, foreign_todo] loop
    if mcp_oauth_private.request_write(connection_key, actor, 'fixture-client', 'todo',
        'delete', gen_random_uuid(), jsonb_build_object(
          'ref', mcp_oauth_private.write_ref(connection_key, 'todo', target))) is not null then
      raise exception 'REHEARSAL_TODO_TARGET_VISIBILITY';
    end if;
  end loop;

  insert into public.cart_items(id, family_id, name, quantity, is_checked)
    values (batch_cart, home, 'fixture selected delete', 1, false),
           (checked_cart, home, 'fixture checked delete', 1, true),
           (checkout_cart, home, 'fixture checkout only', 1, true),
           (foreign_cart, away, 'fixture foreign shopping', 1, true);
  if mcp_oauth_private.request_write(connection_key, actor, 'fixture-client', 'shopping',
    'delete-selected', gen_random_uuid(), jsonb_build_object('entries', jsonb_build_array(jsonb_build_object(
      'ref', mcp_oauth_private.write_ref(connection_key, 'shopping', foreign_cart))))) is not null then
    raise exception 'REHEARSAL_CART_TARGET_VISIBILITY';
  end if;
  select id into fixture_unit from public.units where family_id = home order by id limit 1;
  select id into fixture_category from public.inventory_categories where family_id = home order by id limit 1;
  select id into fixture_location from public.locations where family_id = home and enabled order by id limit 1;
  if fixture_unit is null or fixture_category is null or fixture_location is null then
    raise exception 'REHEARSAL_CART_SEED_METADATA';
  end if;

  for action in 1..13 loop
    area := case when action <= 5 then 'todo' else 'shopping' end;
    target_ref := mcp_oauth_private.write_ref(connection_key, area, target_id);
    select step.operation, step.payload into operation, payload from (values
      (1, 'add', '{"item":{"title":"fixture todo","visibility":"shared","due_on":null}}'::jsonb),
      (2, 'save', jsonb_build_object('ref', target_ref, 'item', '{"title":"fixture updated todo","visibility":"private","due_on":null}'::jsonb)),
      (3, 'set_done', jsonb_build_object('ref', target_ref, 'done', true)),
      (4, 'delete', jsonb_build_object('ref', target_ref)),
      (5, 'undo', jsonb_build_object('previous', previous)),
      (6, 'add', jsonb_build_object('duplicate', 'ask', 'item', jsonb_build_object('name', 'fixture cart', 'quantity', 1, 'unit_id', fixture_unit))),
      (7, 'save', jsonb_build_object('ref', target_ref, 'item', jsonb_build_object('name', 'fixture updated cart', 'quantity', 2, 'unit_id', fixture_unit))),
      (8, 'check', jsonb_build_object('ref', target_ref, 'checked', true)),
      (9, 'checkout', jsonb_build_object('entries', jsonb_build_array(
        jsonb_build_object('ref', target_ref, 'quantity', 2, 'unit_id', fixture_unit,
          'category_id', fixture_category, 'location_id', fixture_location, 'expires_on', null),
        jsonb_build_object('ref', mcp_oauth_private.write_ref(connection_key, 'shopping', checkout_cart), 'stock', false)))),
      (10, 'undo-restock', jsonb_build_object('previous', previous)),
      (11, 'delete', jsonb_build_object('ref', target_ref)),
      (12, 'delete-selected', jsonb_build_object('entries', jsonb_build_array(jsonb_build_object(
        'ref', mcp_oauth_private.write_ref(connection_key, 'shopping', batch_cart))))),
      (13, 'clear-checked', jsonb_build_object('entries', jsonb_build_array(jsonb_build_object(
        'ref', mcp_oauth_private.write_ref(connection_key, 'shopping', checked_cart)))))
    ) as step(number, operation, payload) where step.number = action;

    request_id := gen_random_uuid();
    proposed := mcp_oauth_private.request_write(connection_key, actor, 'fixture-client',
      area, operation, request_id, payload::text::jsonb);
    if proposed->>'status' is distinct from 'pending' or proposed is distinct from
      mcp_oauth_private.request_write(connection_key, actor, 'fixture-client', area, operation, request_id, payload) then
      raise exception 'REHEARSAL_PROPOSAL_STEP_%', action;
    end if;
    previous := (proposed->>'id')::uuid;
    preview := public.mcp_write_confirmation(previous);
    if preview->>'status' is distinct from 'pending' or preview->>'proof' is null then
      raise exception 'REHEARSAL_PREVIEW_STEP_%', action;
    end if;

    if action = 1 then
      if exists (select 1 from public.todos where family_id = home and owner_id = actor) then
        raise exception 'REHEARSAL_PROPOSAL_MUTATED_TODO';
      end if;
      perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', actor, 'role', 'authenticated', 'session_id', gen_random_uuid())::text, true);
      if public.mcp_write_confirmation(previous, preview->>'proof', 'approve') is not null then
        raise exception 'REHEARSAL_WRONG_SESSION_APPROVED';
      end if;
      perform set_config('request.jwt.claim.sub', partner::text, true);
      perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', partner, 'role', 'authenticated', 'session_id', gen_random_uuid())::text, true);
      if public.mcp_write_confirmation(previous) is not null then raise exception 'REHEARSAL_PARTNER_PREVIEW'; end if;
      perform set_config('request.jwt.claim.sub', actor::text, true);
      perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', actor, 'role', 'authenticated', 'session_id', session_id)::text, true);
    end if;

    result := public.mcp_write_confirmation(previous, preview->>'proof', 'approve');
    if result->>'status' is distinct from 'executed' or
      (public.mcp_write_confirmation(previous, preview->>'proof', 'approve')->>'status') is distinct from 'executed' then
      raise exception 'REHEARSAL_CONFIRM_OR_REPLAY_STEP_%', action;
    end if;

    case action
      when 1 then
        select id into strict target_id from public.todos where family_id = home and title = 'fixture todo';
      when 2 then
        if not exists (select 1 from public.todos where id = target_id and title = 'fixture updated todo' and visibility = 'private') then
          raise exception 'REHEARSAL_TODO_SAVE'; end if;
      when 3 then
        if not exists (select 1 from public.todos where id = target_id and completed_at is not null) then
          raise exception 'REHEARSAL_TODO_DONE'; end if;
      when 4 then
        if exists (select 1 from public.todos where id = target_id) then raise exception 'REHEARSAL_TODO_DELETE'; end if;
      when 5 then
        if not exists (select 1 from public.todos where id = target_id and title = 'fixture updated todo') then
          raise exception 'REHEARSAL_TODO_UNDO'; end if;
      when 6 then
        select id into strict target_id from public.cart_items where family_id = home and name = 'fixture cart';
        if (mcp_oauth_private.request_write(connection_key, actor, 'fixture-client', area,
          operation, gen_random_uuid(), payload)->>'status') is distinct from 'duplicate' then
          raise exception 'REHEARSAL_CART_DUPLICATE'; end if;
      when 7 then
        if not exists (select 1 from public.cart_items where id = target_id and name = 'fixture updated cart' and quantity = 2) then
          raise exception 'REHEARSAL_CART_SAVE'; end if;
      when 8 then
        if not exists (select 1 from public.cart_items where id = target_id and is_checked) then raise exception 'REHEARSAL_CART_CHECK'; end if;
      when 9 then
        if not exists (select 1 from public.cart_items c join public.inventory_items i on i.id = c.inventory_item_id
          where c.id = target_id and c.purchased_at is not null and i.quantity = 2)
          or not exists (select 1 from public.cart_items where id = checkout_cart
          and purchased_at is not null and inventory_item_id is null) then raise exception 'REHEARSAL_CART_CHECKOUT'; end if;
      when 10 then
        if (select count(*) from public.cart_items where id in (target_id, checkout_cart) and purchased_at is null) <> 2
          or exists (select 1 from public.inventory_items where family_id = home and name = 'fixture updated cart') then
          raise exception 'REHEARSAL_CART_UNDO'; end if;
      when 11 then
        if exists (select 1 from public.cart_items where id = target_id) then raise exception 'REHEARSAL_CART_DELETE'; end if;
      when 12 then
        if exists (select 1 from public.cart_items where id = batch_cart) then raise exception 'REHEARSAL_CART_DELETE_SELECTED'; end if;
      when 13 then
        if exists (select 1 from public.cart_items where id = checked_cart) then raise exception 'REHEARSAL_CART_CLEAR_CHECKED'; end if;
    end case;
  end loop;

  -- The existing read RPC belongs to the reader role and grants EXECUTE to the OAuth login.
  -- The final rollback also removes any SET-only membership granted for this test.
  if not pg_has_role(session_user, 'kimjipsa_mcp_oauth', 'SET') then
    grant kimjipsa_mcp_oauth to current_user with inherit false, set true;
  end if;

  update mcp_oauth_private.connections set requests = 59, window_started_at = date_trunc('minute', statement_timestamp())
    where id = connection_key;
  set local role kimjipsa_mcp_oauth;
  result := mcp_oauth_private.list_todos(connection_key, actor, 20, null);
  perform set_config('role', ddl_role_setting, true);
  if result->>'status' is distinct from 'ok' then
    raise exception 'REHEARSAL_READ_RATE_LIMIT'; end if;
  if (mcp_oauth_private.find_write_targets(connection_key, actor, 'fixture-client', 'todo', '', null)->>'status') is distinct from 'limited'
    or (mcp_oauth_private.request_write(connection_key, actor, 'fixture-client', 'todo', 'status', previous, '{}')->>'status') is distinct from 'limited'
    then raise exception 'REHEARSAL_SHARED_RATE_LIMIT'; end if;

  update mcp_oauth_private.connections set requests = 0 where id = connection_key;
  proposed := mcp_oauth_private.request_write(connection_key, actor, 'fixture-client', 'todo',
    'add', gen_random_uuid(), '{"item":{"title":"fixture disabled approval","visibility":"shared"}}');
  previous := (proposed->>'id')::uuid;
  preview := public.mcp_write_confirmation(previous);
  if preview->>'proof' is null then raise exception 'REHEARSAL_DISABLED_FIXTURE'; end if;
  update mcp_oauth_private.write_domains set enabled = false;
  set local role kimjipsa_mcp_oauth;
  result := mcp_oauth_private.list_todos(connection_key, actor, 20, null);
  perform set_config('role', ddl_role_setting, true);
  if public.mcp_write_confirmation(previous, preview->>'proof', 'approve') is not null
    or mcp_oauth_private.find_write_targets(connection_key, actor, 'fixture-client', 'todo', '', null) is not null
    or result->>'status' is distinct from 'ok'
    or exists (select 1 from public.todos where family_id = home and title = 'fixture disabled approval') then
    raise exception 'REHEARSAL_DISABLED_DOMAIN_MUST_PRESERVE_READ_ONLY';
  end if;
  raise exception using errcode = 'KJ004',
    message = 'MCP_WRITE_REHEARSAL_OK: 13 actions, privacy, ACL, rate limit and serial replay passed; rolling back';
end;
$rehearsal$;
