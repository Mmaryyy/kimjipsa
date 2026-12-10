-- SQL Editor trial for CART-07–09 / INV-12. Unexecuted.
-- Paste and run this entire file as one submission in an authorized test project with the prior migrations.
-- A Realtime client must have initialized today's realtime.messages partition for the signal assertions.
-- The DDL, isolated fixtures, and assertions share one transaction and end with ROLLBACK.
begin;

create or replace function public.write_cart(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  family uuid := private.current_family_id();
  actor uuid := auth.uid();
  cart_snapshot jsonb;
  inventory_snapshot jsonb;
  result jsonb;
  undo_token uuid;
  entry jsonb;
  field text;
  uuid_pattern constant text := '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$';
begin
  if actor is null then raise exception 'unauthorized'; end if;
  if family is null then raise exception 'family_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(family::text, 6));
  if payload->>'action' = 'checkout' then
    if jsonb_typeof(payload->'entries') is distinct from 'array' then
      raise exception 'invalid_cart';
    end if;
    if jsonb_array_length(payload->'entries') not between 1 and 500 then
      raise exception 'invalid_cart';
    end if;
    for entry in select value from jsonb_array_elements(payload->'entries') loop
      if jsonb_typeof(entry) is distinct from 'object'
        or jsonb_typeof(entry->'id') is distinct from 'string'
        or (entry->>'id') !~* uuid_pattern then raise exception 'invalid_cart'; end if;
      if entry ? 'stock' then
        if entry->'stock' is distinct from 'false'::jsonb
          or entry - array['id', 'stock'] <> '{}'::jsonb then
          raise exception 'invalid_cart';
        end if;
      else
        if entry - array['id', 'quantity', 'unit_id', 'category_id', 'location_id', 'expires_on'] <> '{}'::jsonb
          or jsonb_typeof(entry->'quantity') is distinct from 'number'
          or coalesce(jsonb_typeof(entry->'expires_on'), '') not in ('string', 'null') then
          raise exception 'invalid_cart';
        end if;
        foreach field in array array['unit_id', 'category_id', 'location_id'] loop
          if jsonb_typeof(entry->field) is distinct from 'string'
            or (entry->>field) !~* uuid_pattern then raise exception 'invalid_cart'; end if;
        end loop;
        begin
          if (entry->>'quantity')::double precision <= 0 then raise exception 'invalid_cart'; end if;
          if entry->>'expires_on' is not null then
            if (entry->>'expires_on') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
              raise exception 'invalid_cart';
            end if;
            perform (entry->>'expires_on')::date;
          end if;
        exception when numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then
          raise exception 'invalid_cart';
        end;
      end if;
    end loop;
    if (select count(distinct (value->>'id')::uuid) from jsonb_array_elements(payload->'entries'))
      <> jsonb_array_length(payload->'entries') then raise exception 'invalid_cart'; end if;
  end if;
  if payload->>'action' in ('restock', 'checkout') then
    select coalesce(jsonb_agg(to_jsonb(c)), '[]') into cart_snapshot
      from public.cart_items c where c.family_id = family and c.purchased_at is null;
    select coalesce(jsonb_agg(to_jsonb(i)), '[]') into inventory_snapshot
      from public.inventory_items i where i.family_id = family and exists (
        select 1 from public.cart_items c
          join jsonb_array_elements(payload->'entries') e on c.id = (e->>'id')::uuid
          where c.family_id = family and c.purchased_at is null
            and (i.id = c.inventory_item_id or (c.inventory_item_id is null
              and private.normalize_cart_name(i.name) = private.normalize_cart_name(c.name)))
      );
  end if;
  if payload->>'action' = 'delete-selected' then
    if payload->'ids' is null or jsonb_typeof(payload->'ids') <> 'array' then
      raise exception 'invalid_cart';
    end if;
    if jsonb_array_length(payload->'ids') not between 1 and 500 then
      raise exception 'invalid_cart';
    end if;
    delete from public.cart_items c where c.family_id = family and c.purchased_at is null
      and c.id in (select value::uuid from jsonb_array_elements_text(payload->'ids'));
    return '{}';
  end if;
  result := private.write_cart(payload);
  if payload->>'action' in ('restock', 'checkout') then
    insert into private.cart_restock_undo(family_id, actor_id, cart_before, inventory_before)
      values(family, actor, cart_snapshot, inventory_snapshot)
      returning token into undo_token;
    result := result || jsonb_build_object('undoToken', undo_token);
  end if;
  return result;
end;
$$;

create or replace function private.write_cart_with_unbatched_inventory(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  family uuid := private.current_family_id();
  actor uuid := auth.uid();
  action text := payload->>'action';
  target uuid := (payload->>'id')::uuid;
  item jsonb := payload->'item';
  current_cart public.cart_items;
  current_inventory public.inventory_items;
  entry jsonb;
  results jsonb := '[]';
  ids uuid[];
  counter integer := 0;
begin
  if actor is null then raise exception 'unauthorized'; end if;
  if family is null then raise exception 'family_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(family::text, 6));
  if target is not null then
    select * into current_cart from public.cart_items
      where id = target and family_id = family and purchased_at is null for update;
    if not found then raise exception 'cart_not_found'; end if;
  end if;
  if action in ('add', 'save') then
    if item is null or item->>'name' is null or private.normalize_cart_name(item->>'name') = ''
      or (item->>'quantity') is null
      or (item->>'quantity')::numeric <= 0 or (item->>'quantity')::numeric in ('NaN'::numeric, 'Infinity'::numeric)
      or (action = 'save' and target is null)
      then raise exception 'invalid_cart'; end if;
    if (item->>'unit_id') is not null and not exists(
      select 1 from public.units where id = (item->>'unit_id')::uuid and family_id = family)
      then raise exception 'invalid_cart'; end if;
    if (item->>'category_id') is not null and not exists(
      select 1 from public.inventory_categories where id = (item->>'category_id')::uuid and family_id = family)
      then raise exception 'invalid_cart'; end if;
    if (item->>'inventory_item_id') is not null and not exists(
      select 1 from public.inventory_items where id = (item->>'inventory_item_id')::uuid and family_id = family)
      then raise exception 'invalid_cart'; end if;
    if action = 'add' then
      select * into current_cart from public.cart_items where family_id = family and purchased_at is null
        and private.normalize_cart_name(name) = private.normalize_cart_name(item->>'name')
        order by id limit 1;
      if found then
        if coalesce(payload->>'duplicate', 'ask') = 'ask' then
          return jsonb_build_object('duplicate', to_jsonb(current_cart));
        elsif payload->>'duplicate' = 'merge' then
          -- A quantity merge never silently converts incompatible units.
          if current_cart.unit_id is distinct
            from (item->>'unit_id')::uuid then raise exception 'cart_unit_mismatch'; end if;
          update public.cart_items set quantity = quantity + (item->>'quantity')::numeric where id = current_cart.id;
          return '{}';
        elsif payload->>'duplicate' <> 'separate' then raise exception 'invalid_cart'; end if;
      end if;
    end if;
    insert into public.cart_items(id, family_id, name, quantity, unit_id, category_id, memo, link_url, added_by,
      inventory_item_id)
      values(coalesce(target, gen_random_uuid()), family, btrim(item->>'name'), (item->>'quantity')::numeric,
        (item->>'unit_id')::uuid, (item->>'category_id')::uuid, coalesce(item->>'memo',''),
          coalesce(item->>'link_url',''),
        actor, (item->>'inventory_item_id')::uuid)
      on conflict(id) do update set name = excluded.name, quantity = excluded.quantity, unit_id = excluded.unit_id,
        category_id = excluded.category_id, memo = excluded.memo, link_url = excluded.link_url,
        inventory_item_id = excluded.inventory_item_id returning * into current_cart;
    return jsonb_build_object('item', to_jsonb(current_cart));
  elsif action = 'check' and target is not null then
    if jsonb_typeof(payload->'checked') <> 'boolean'
      or payload->'checked' is null then raise exception 'invalid_cart'; end if;
    update public.cart_items set is_checked = (payload->>'checked')::boolean,
      checked_by = case when (payload->>'checked')::boolean then actor else null end,
      checked_at = case when (payload->>'checked')::boolean then now() else null end where id = target
      and is_checked is distinct from (payload->>'checked')::boolean;
  elsif action = 'delete' and target is not null then
    delete from public.cart_items where id = target;
  elsif action in ('clear-checked', 'order') then
    if payload->'ids' is null or jsonb_typeof(payload->'ids') <> 'array'
      or jsonb_array_length(payload->'ids') not between 1 and 500
      then raise exception 'invalid_cart'; end if;
    select array_agg(value::uuid) into ids from jsonb_array_elements_text(payload->'ids');
    if action = 'clear-checked' then
      delete from public.cart_items where family_id = family and id = any(ids) and is_checked and purchased_at is null;
    else
      if cardinality(ids) <> (select count(distinct unnest_id) from unnest(ids) unnest_id)
        or cardinality(ids) <> (select count(*) from public.inventory_categories where family_id = family)
        or exists(select 1 from unnest(ids) i where not exists(
          select 1 from public.inventory_categories c where c.id = i and c.family_id = family))
        then raise exception 'invalid_cart'; end if;
      update public.inventory_categories c set sort_order = position.ordinality - 1
        from unnest(ids) with ordinality position(id, ordinality) where c.id = position.id and c.family_id = family;
    end if;
  elsif action in ('restock', 'checkout') then
    if payload->'entries' is null or jsonb_typeof(payload->'entries') <> 'array'
      or jsonb_array_length(payload->'entries') not between 1 and 500
      then raise exception 'invalid_cart'; end if;
    if (select count(distinct value->>'id') from jsonb_array_elements(payload->'entries'))
      <> jsonb_array_length(payload->'entries') then raise exception 'invalid_cart'; end if;
    for entry in select value from jsonb_array_elements(payload->'entries') loop
      select * into current_cart from public.cart_items where id = (entry->>'id')::uuid
        and family_id = family and is_checked and purchased_at is null for update;
      if not found then raise exception 'cart_changed'; end if;
      if action = 'checkout' and entry->'stock' = 'false'::jsonb then
        update public.cart_items set purchased_at = now() where id = current_cart.id;
        continue;
      end if;
      select * into current_inventory from public.inventory_items where family_id = family and
        (id = current_cart.inventory_item_id or (current_cart.inventory_item_id is null and
          private.normalize_cart_name(name) = private.normalize_cart_name(current_cart.name)))
        order by id limit 1 for update;
      if (entry->>'quantity') is null or (entry->>'quantity')::numeric <= 0
        or (entry->>'quantity')::numeric in ('NaN'::numeric, 'Infinity'::numeric)
        then raise exception 'invalid_cart'; end if;
      if not exists(select 1 from public.units where id = (entry->>'unit_id')::uuid and family_id = family)
        or not exists(select 1 from public.inventory_categories where id = (entry->>'category_id')::uuid
          and family_id = family)
        or not exists(select 1 from public.locations where id = (entry->>'location_id')::uuid and family_id = family
          and (enabled or id = current_inventory.location_id)) then raise exception 'invalid_cart'; end if;
      if current_inventory.id is not null then
        if current_inventory.mode = 'quantity' and current_inventory.unit_id is distinct from (entry->>'unit_id')::uuid
          then raise exception 'cart_unit_mismatch'; end if;
        update public.inventory_items set
          quantity = case when mode = 'quantity' then quantity + (entry->>'quantity')::numeric else quantity end,
          status = 'enough', location_id = (entry->>'location_id')::uuid, expires_on = (entry->>'expires_on')::date
          where id = current_inventory.id returning * into current_inventory;
      else
        insert into public.inventory_items(family_id, name, mode, quantity, status, unit_id, category_id,
          location_id, expires_on)
          values(family, current_cart.name, 'quantity', (entry->>'quantity')::numeric, 'enough',
            (entry->>'unit_id')::uuid, (entry->>'category_id')::uuid, (entry->>'location_id')::uuid,
            (entry->>'expires_on')::date) returning * into current_inventory;
      end if;
      update public.cart_items set purchased_at = now(), inventory_item_id = current_inventory.id
        where id = current_cart.id;
      results := results || jsonb_build_array(jsonb_build_object('name', current_inventory.name,
        'quantity', current_inventory.quantity, 'status', current_inventory.status, 'unit_id',
          current_inventory.unit_id));
      counter := counter + 1;
    end loop;
    return jsonb_build_object('results', results);
  else raise exception 'invalid_cart'; end if;
  return '{}';
end;
$$;

create or replace function private.write_cart(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  started boolean := false;
  result jsonb;
begin
  if payload->>'action' in ('restock', 'checkout') then
    started := private.begin_inventory_change_batch();
  end if;
  result := private.write_cart_with_unbatched_inventory(payload);
  perform private.finish_inventory_change_batch(started);
  return result;
end;
$$;

-- Fixtures follow cart_restock_undo.sql and inventory_change_signals.sql.
do $trial$
declare
  purchaser uuid := gen_random_uuid();
  partner uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  household uuid := gen_random_uuid();
  other_household uuid := gen_random_uuid();
  cart_stock uuid := gen_random_uuid();
  cart_new uuid := gen_random_uuid();
  cart_linked_off uuid := gen_random_uuid();
  cart_unlinked_off uuid := gen_random_uuid();
  cart_foreign uuid := gen_random_uuid();
  unit uuid;
  category uuid;
  location uuid;
  stock uuid := gen_random_uuid();
  linked_off uuid := gen_random_uuid();
  own_channel text := 'family:' || household::text || ':changes';
  other_channel text := 'family:' || other_household::text || ':changes';
  stocked jsonb;
  off_entries jsonb;
  entries jsonb;
  command jsonb;
  result jsonb;
  bad_entries jsonb;
  cart_before jsonb;
  stock_before jsonb;
  token uuid;
  signal_ids uuid[];
  expected_ids uuid[];
  expected_stocked integer;
  mode text;
begin
  if not has_function_privilege('authenticated', 'public.write_cart(jsonb)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.undo_cart_restock(uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.write_cart(jsonb)', 'EXECUTE')
    or has_function_privilege('anon', 'public.undo_cart_restock(uuid)', 'EXECUTE')
    or has_function_privilege('authenticated', 'private.write_cart(jsonb)', 'EXECUTE')
    or has_function_privilege('authenticated', 'private.write_cart_with_unbatched_inventory(jsonb)', 'EXECUTE')
    or has_table_privilege('authenticated', 'public.cart_items', 'INSERT, UPDATE, DELETE') then
    raise exception 'Checkout RPC or table permissions changed';
  end if;

  insert into auth.users(id) values (purchaser), (partner), (outsider);
  insert into public.users(id, provider, provider_user_id, display_name,
    terms_accepted_at, privacy_accepted_at, terms_version)
    values (purchaser, 'google', purchaser::text, '구매자', now(), now(), 'test'),
      (partner, 'google', partner::text, '구성원', now(), now(), 'test'),
      (outsider, 'google', outsider::text, '다른가정', now(), now(), 'test');
  insert into public.families(id, name)
    values (household, '구매 완료 시험'), (other_household, '다른 가정');
  insert into public.memberships(user_id, family_id, role)
    values (purchaser, household, 'admin'), (partner, household, 'member'),
      (outsider, other_household, 'admin');

  select id into strict unit from public.units where family_id = household order by id limit 1;
  select id into strict category from public.inventory_categories where family_id = household order by id limit 1;
  select id into strict location from public.locations where family_id = household and enabled order by id limit 1;
  insert into public.inventory_items(id, family_id, name, quantity, status, unit_id, location_id)
    values (stock, household, '기존 재고', 3, 'low', unit, location),
      (linked_off, household, '미반영 재고', 9, 'low', unit, location);
  if not exists (select 1 from realtime.messages where topic = own_channel
    and event = 'change' and payload = '{"topic":"inventory"}'::jsonb) then
    raise exception 'Realtime inventory signal missing during fixture setup';
  end if;

  insert into public.cart_items(id, family_id, name, quantity, unit_id, category_id,
    inventory_item_id, added_by, checked_by, is_checked, checked_at, memo)
    values (cart_stock, household, '기존 재고', 2, unit, category, stock, purchaser, partner, true, now(), ''),
      (cart_new, household, '신규 재고', 2, unit, category, null, purchaser, purchaser, true, now(), ''),
      (cart_linked_off, household, '미반영 재고', 4, null, null, linked_off, purchaser, partner, true, now(), '유지'),
      (cart_unlinked_off, household, '구매만', 5, null, null, null, purchaser, partner, true, now(), '최신'),
      (cart_foreign, other_household, '다른 가정 항목', 1, null, null, null, outsider, outsider, true, now(), '');
  insert into public.cart_items(family_id, name, quantity, purchased_at)
    values (household, '구매 만', 1, now() - interval '1 day');

  select jsonb_agg(to_jsonb(c) order by c.id) into cart_before
    from public.cart_items c where c.family_id = household;
  select jsonb_agg(to_jsonb(i) order by i.id) into stock_before
    from public.inventory_items i where i.family_id = household;
  select jsonb_agg(jsonb_build_object(
    'id', id, 'quantity', 2, 'unit_id', unit, 'category_id', category,
    'location_id', location, 'expires_on', '2027-01-01'
  ) order by idx) into stocked from unnest(array[cart_stock, cart_new]) with ordinality rows(id, idx);
  off_entries := jsonb_build_array(
    jsonb_build_object('id', cart_linked_off, 'stock', false),
    jsonb_build_object('id', cart_unlinked_off, 'stock', false)
  );

  set local role anon;
  begin
    perform public.write_cart(jsonb_build_object('action', 'checkout', 'entries', off_entries));
    raise exception 'Anonymous checkout succeeded';
  exception when insufficient_privilege then
    null;
  end;
  reset role;

  foreach mode in array array['legacy', 'mixed', 'all-off'] loop
    expected_stocked := case when mode = 'all-off' then 0 else 2 end;
    expected_ids := case mode
      when 'legacy' then array[cart_stock, cart_new]
      when 'mixed' then array[cart_stock, cart_new, cart_linked_off, cart_unlinked_off]
      else array[cart_linked_off, cart_unlinked_off]
    end;
    entries := case mode
      when 'legacy' then stocked
      when 'mixed' then jsonb_build_array(off_entries->0, stocked->0, off_entries->1, stocked->1)
      else off_entries
    end;
    command := jsonb_build_object(
      'action', case when mode = 'legacy' then 'restock' else 'checkout' end, 'entries', entries
    );
    signal_ids := array(select m.id from realtime.messages m where m.topic in (own_channel, other_channel));
    perform set_config('request.jwt.claim.sub', purchaser::text, true);
    set local role authenticated;
    result := public.write_cart(command);
    token := (result->>'undoToken')::uuid;
    if token is null or jsonb_array_length(result->'results') is distinct from expected_stocked then
      raise exception 'Wrong result shape for %: %', mode, result;
    end if;
    if mode <> 'legacy' and not exists (
      select 1 from public.frequent_cart_items() where id = cart_unlinked_off and memo = '최신'
    ) then
      raise exception 'Purchase-only row missing from frequent history';
    end if;
    begin
      perform public.write_cart(command);
      raise exception 'A stale replay succeeded';
    exception when raise_exception then
      if sqlerrm <> 'cart_changed' then raise; end if;
    end;
    reset role;

    if exists (
      select 1 from public.cart_items c join jsonb_array_elements(cart_before) b on c.id = (b->>'id')::uuid
      where (c.purchased_at is not null) is distinct from
        (c.id = any(expected_ids) or b->>'purchased_at' is not null)
    ) then raise exception 'Unexpected completed set for %', mode; end if;
    if exists (
      select 1 from public.cart_items c join jsonb_array_elements(cart_before) b on c.id = (b->>'id')::uuid
      where c.id in (cart_linked_off, cart_unlinked_off)
        and (to_jsonb(c) - 'purchased_at') is distinct from (b - 'purchased_at')
    ) then raise exception 'Off row lost its metadata, check or inventory link'; end if;
    if exists (
      select 1 from public.inventory_items i
      where i.id = linked_off and to_jsonb(i) is distinct from (
        select b from jsonb_array_elements(stock_before) b where (b->>'id')::uuid = linked_off
      )
    ) or not exists (select 1 from public.inventory_items where id = linked_off) then
      raise exception 'Off row touched linked inventory';
    end if;
    if expected_stocked > 0 and (
      (select quantity from public.inventory_items where id = stock) is distinct from 5::numeric
      or result#>>'{results,0,name}' is distinct from '기존 재고'
      or result#>>'{results,1,name}' is distinct from '신규 재고'
      or not exists (
        select 1 from public.inventory_items
        where family_id = household and name = '신규 재고'
          and quantity = 2 and expires_on = '2027-01-01'
      )
    ) then raise exception 'Stocked rows failed to merge and create for %', mode; end if;
    if expected_stocked = 0 and (
      select jsonb_agg(to_jsonb(i) order by i.id) from public.inventory_items i where i.family_id = household
    ) is distinct from stock_before then raise exception 'All-off checkout wrote inventory'; end if;
    if (select count(*) from realtime.messages m where m.topic = own_channel and not (m.id = any(signal_ids)))
      <> (case when expected_stocked = 0 then 0 else 1 end)
      or exists (select 1 from realtime.messages m
        where m.topic in (own_channel, other_channel) and not (m.id = any(signal_ids))
          and (m.topic, m.event, m.extension, m.private, m.payload) is distinct from
            (own_channel, 'change', 'broadcast', true, '{"topic":"inventory"}'::jsonb))
      then raise exception 'Incorrect checkout Realtime batching for %', mode;
    end if;

    if mode = 'all-off' then
      -- Force the first inventory update to succeed before a stale or foreign final row aborts.
      foreach bad_entries in array array[
        jsonb_build_array(stocked->0, off_entries->0),
        jsonb_build_array(stocked->0, jsonb_build_object('id', cart_foreign, 'stock', false)),
        jsonb_build_array(stocked->0, jsonb_set(stocked->1, '{location_id}', to_jsonb(gen_random_uuid())))
      ] loop
        set local role authenticated;
        begin
          perform public.write_cart(jsonb_build_object('action', 'checkout', 'entries', bad_entries));
          raise exception 'Invalid last entry succeeded';
        exception when raise_exception then
          if sqlerrm <> (case when (bad_entries->1) ? 'stock' then 'cart_changed' else 'invalid_cart' end)
            then raise; end if;
        end;
        reset role;
      end loop;
      if exists (select 1 from public.cart_items where id in (cart_stock, cart_new, cart_foreign) and purchased_at is not null)
        or (select jsonb_agg(to_jsonb(i) order by i.id) from public.inventory_items i where i.family_id = household)
          is distinct from stock_before
        or not exists (select 1 from private.cart_restock_undo u where u.family_id = household and u.token = token)
        or exists (select 1 from realtime.messages m where m.topic in (own_channel, other_channel) and not (m.id = any(signal_ids)))
        then raise exception 'A failed checkout leaked a write or invalidated the prior token';
      end if;

      foreach bad_entries in array array[
        '{}'::jsonb, '[]'::jsonb,
        (select jsonb_agg(off_entries->0) from generate_series(1, 501)),
        jsonb_build_array(jsonb_build_object('id', 'bad-id', 'stock', false)),
        jsonb_build_array(off_entries->0 || '{"quantity":1}'::jsonb),
        jsonb_build_array(off_entries->0 || '{"stock":"false"}'::jsonb),
        jsonb_build_array(off_entries->0 || '{"stock":true}'::jsonb),
        jsonb_build_array(off_entries->0, jsonb_build_object('id', upper(cart_linked_off::text), 'stock', false)),
        jsonb_build_array(stocked->0 || '{"quantity":"2"}'::jsonb),
        jsonb_build_array(stocked->0 || '{"expires_on":"2027-02-30"}'::jsonb)
      ] loop
        set local role authenticated;
        begin
          perform public.write_cart(jsonb_build_object('action', 'checkout', 'entries', bad_entries));
          raise exception 'Malformed checkout accepted';
        exception when raise_exception then
          if sqlerrm <> 'invalid_cart' then raise; end if;
        end;
        reset role;
      end loop;

      perform set_config('request.jwt.claim.sub', outsider::text, true);
      set local role authenticated;
      if exists (select 1 from public.cart_items where family_id = household) then
        raise exception 'Cart RLS exposed another family';
      end if;
      begin
        perform public.write_cart(jsonb_build_object('action', 'checkout', 'entries',
          jsonb_build_array(jsonb_build_object('id', cart_stock, 'stock', false))));
        raise exception 'Another family purchased a row';
      exception when raise_exception then
        if sqlerrm <> 'cart_changed' then raise; end if;
      end;
      reset role;
    end if;

    perform set_config('request.jwt.claim.sub', partner::text, true);
    set local role authenticated;
    begin
      perform public.undo_cart_restock(token);
      raise exception 'The partner could use someone else''s token';
    exception when raise_exception then
      if sqlerrm <> 'restock_undo_unavailable' then raise; end if;
    end;
    reset role;

    signal_ids := array(select m.id from realtime.messages m where m.topic in (own_channel, other_channel));
    perform set_config('request.jwt.claim.sub', purchaser::text, true);
    set local role authenticated;
    perform public.undo_cart_restock(token);
    begin
      perform public.undo_cart_restock(token);
      raise exception 'The token could be reused';
    exception when raise_exception then
      if sqlerrm <> 'restock_undo_unavailable' then raise; end if;
    end;
    reset role;
    if (select jsonb_agg(to_jsonb(c) order by c.id) from public.cart_items c where c.family_id = household)
      is distinct from cart_before or (
        select jsonb_agg(to_jsonb(i) order by i.id) from public.inventory_items i where i.family_id = household
      ) is distinct from stock_before then raise exception 'Undo did not restore the fixtures for %', mode; end if;
    if (select count(*) from realtime.messages m where m.topic = own_channel and not (m.id = any(signal_ids)))
      <> (case when expected_stocked = 0 then 0 else 1 end)
      or exists (select 1 from realtime.messages m where m.topic = other_channel and not (m.id = any(signal_ids)))
      then raise exception 'Incorrect undo Realtime batching for %', mode;
    end if;
  end loop;

  command := jsonb_build_object('action', 'checkout', 'entries', off_entries);
  set local role authenticated;
  token := (public.write_cart(command)->>'undoToken')::uuid;
  reset role;
  update private.cart_restock_undo u set expires_at = clock_timestamp() - interval '1 second'
    where u.family_id = household and u.token = token;
  set local role authenticated;
  begin
    perform public.undo_cart_restock(token);
    raise exception 'An expired token succeeded';
  exception when raise_exception then
    if sqlerrm <> 'restock_undo_unavailable' then raise; end if;
  end;
  -- A subsequent cart mutation also invalidates a fresh, otherwise eligible token.
  token := (public.write_cart(jsonb_build_object('action', 'checkout', 'entries', jsonb_build_array(stocked->0)))->>'undoToken')::uuid;
  perform public.write_cart(jsonb_build_object('action', 'check', 'id', cart_new, 'checked', false));
  begin
    perform public.undo_cart_restock(token);
    raise exception 'The token survived a cart mutation';
  exception when raise_exception then
    if sqlerrm <> 'restock_undo_unavailable' then raise; end if;
  end;
  reset role;
end;
$trial$;

rollback;
