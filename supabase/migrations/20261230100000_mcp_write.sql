begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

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

select cron.schedule('kimjipsa-mcp-write-cleanup', '*/5 * * * *', $job$
  update mcp_oauth_private.write_proposals set command = null, snapshot = null,
    status = case when status = 'pending' then 'expired' else status end
    where expires_at <= clock_timestamp() and (command is not null or snapshot is not null);
  delete from mcp_oauth_private.write_proposals where expires_at < clock_timestamp() - interval '1 day';
$job$);

commit;
