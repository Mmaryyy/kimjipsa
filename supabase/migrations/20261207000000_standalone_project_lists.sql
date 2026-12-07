-- Feature support only. Apply cleanup separately after app deployment.
begin;

create or replace function private.visible_project_list(target_list uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.project_lists l join public.projects p on p.id=l.project_id and p.family_id=l.family_id
   where l.id=target_list and l.family_id=private.current_family_id() and
     (case when exists(select from public.project_decisions d where d.candidate_list_id=l.id and d.project_id=l.project_id and d.family_id=l.family_id) then 'decisions' else 'lists' end)=any(p.modules));
$$;

create or replace function private.write_choice_list(payload jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  family uuid := private.current_family_id();
  project uuid := (payload->>'projectId')::uuid;
  list_id_input uuid := (payload->>'listId')::uuid;
  target uuid := (payload->>'id')::uuid;
  operation text := payload->>'action';
  item jsonb := payload->'item';
  list public.project_lists;
  current_list public.project_lists;
  list_item public.project_list_items;
  tag_key text := payload->>'tagKey';
  tag_keys text[];
  column_keys text[];
  blocked_items text;
  photo_id uuid;
  photo_path text;
  result uuid;
begin
  if actor is null then raise exception 'unauthorized'; end if;
  if family is null then raise exception 'family_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(family::text, 8));
  if not exists (
    select 1 from public.projects where id = project and family_id = family
      and (('lists'=any(modules)) or ('decisions'=any(modules)))
  ) then raise exception 'project_not_found'; end if;

  if operation in ('save_list', 'delete_list', 'disconnect_list_quantity') then
    list_id_input := target;
  end if;
  if list_id_input is not null then
    select * into current_list from public.project_lists
      where id = list_id_input and family_id = family and project_id = project;
    if not found then raise exception 'project_not_found'; end if;
  elsif operation is distinct from 'save_list' then
    raise exception 'invalid_project';
  end if;

  if not exists(select from public.projects p where p.id=project and p.family_id=family
    and (case when exists(select from public.project_decisions d where d.candidate_list_id=current_list.id and d.project_id=project and d.family_id=family) then 'decisions' else 'lists' end)=any(p.modules)) then raise exception 'project_not_found'; end if;
  if current_list.kind='candidates' then
    perform 1 from public.project_decisions d where d.candidate_list_id=current_list.id for update;
    if exists(select from public.project_decisions d where d.candidate_list_id=current_list.id and d.status='decided') and not (operation='save_list_item' and payload->'preserveStatus'='true'::jsonb) then raise exception 'invalid_project'; end if;
  end if;
  if operation in ('reserve_list_photo','finalize_list_photo','delete_list_photo','cancel_list_photo','reorder_list_photos') then
    perform 1 from public.project_list_items i where i.id=target and i.list_id=current_list.id and i.family_id=family for update;
    if not found or current_list.kind<>'candidates' then raise exception 'project_not_found'; end if;
  end if;
  if operation='save_list_item' and exists(select from public.project_decisions d where d.candidate_list_id=current_list.id) and item->>'status'='selected' and current_list.quantity_list_id is null and not exists(select from public.project_list_items where id=target and list_id=current_list.id and status='selected') then raise exception 'invalid_project'; end if;
  case operation
    when 'save_list' then
      if coalesce(jsonb_typeof(item->'name'), '') <> 'string'
        then raise exception 'invalid_project'; end if;
      list := jsonb_populate_record(null::public.project_lists, item);
      if not coalesce(private.valid_project_list_definitions(list.columns, true), false)
        or not coalesce(private.valid_project_list_definitions(list.tags, false), false)
        or (current_list.id is not null and list.kind is distinct from current_list.kind)
      then raise exception 'invalid_project'; end if;

      if list.quantity_list_id is not null and not exists (
        select 1 from public.project_lists roster
        where roster.id = list.quantity_list_id and roster.family_id = family and roster.project_id = project
          and roster.kind = 'people'
          and roster.tags @> jsonb_build_array(jsonb_build_object('key', list.quantity_tag_key))
      ) then raise exception 'invalid_project'; end if;

      if target is null then
        insert into public.project_lists (family_id, project_id, kind, name, columns, tags,
          quantity_list_id, quantity_tag_key, sort_order)
          values (family, project, list.kind, btrim(list.name), list.columns, list.tags,
            list.quantity_list_id, list.quantity_tag_key,
            (select coalesce(max(sort_order) + 1, 0) from public.project_lists where project_id = project))
          returning id into result;
      else
        column_keys := array(select entry->>'key' from jsonb_array_elements(list.columns) as definitions(entry));
        tag_keys := array(select entry->>'key' from jsonb_array_elements(list.tags) as definitions(entry));
        select string_agg('‘' || title || '’', ', ' order by sort_order, id) into blocked_items
          from public.project_list_items
          where list_id = target and family_id = family
            and not private.valid_project_list_values(list.columns, (
              select coalesce(jsonb_object_agg(key, value), '{}')
              from jsonb_each("values") where key = any(column_keys)
            ));
        if blocked_items is not null then
          raise exception 'project_columns_in_use' using detail = blocked_items;
        end if;
        update public.project_list_items as existing set
          "values" = (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(existing."values")
            where key = any(column_keys)),
          tags = array(select key from unnest(existing.tags) as tags(key) where key = any(tag_keys)),
          done_tags = array(select key from unnest(existing.done_tags) as tags(key) where key = any(tag_keys))
          where existing.list_id = target and existing.family_id = family
            and (not existing.tags <@ tag_keys or exists (
              select 1 from jsonb_object_keys(existing."values") as fields(key) where not key = any(column_keys)
            ));
        update public.project_lists set quantity_list_id = null, quantity_tag_key = null
          where quantity_list_id = target and family_id = family and not quantity_tag_key::text = any(tag_keys);
        if current_list.quantity_list_id is not null and list.quantity_list_id is null then
          update public.project_list_items set status='candidate' where list_id=target and status='selected';
        end if;
        update public.project_lists set name = btrim(list.name), columns = list.columns, tags = list.tags,
          quantity_list_id = list.quantity_list_id, quantity_tag_key = list.quantity_tag_key
          where id = target and family_id = family returning id into result;
      end if;

    when 'delete_list' then
      update public.project_lists set quantity_list_id = null, quantity_tag_key = null
        where quantity_list_id = target and family_id = family;
      delete from public.project_lists where id = target and family_id = family returning id into result;

    when 'disconnect_list_quantity' then
      if current_list.quantity_list_id is not null then
        update public.project_list_items set status='candidate' where list_id=target and status='selected';
      end if;
      update public.project_lists set quantity_list_id = null, quantity_tag_key = null
        where id = target and family_id = family and kind = 'candidates' returning id into result;

    when 'save_list_item' then
      if coalesce(jsonb_typeof(item->'title'), '') <> 'string'
        or coalesce(jsonb_typeof(item->'memo'), '') <> 'string'
        or (item->'price' is not null and jsonb_typeof(item->'price') not in ('number', 'null'))
        then raise exception 'invalid_project'; end if;
      if exists (select 1 from jsonb_array_elements(item->'links') as link(value)
        where jsonb_typeof(value) <> 'string') then raise exception 'invalid_project'; end if;
      list_item := jsonb_populate_record(null::public.project_list_items, item);
      tag_keys := array(select entry->>'key' from jsonb_array_elements(current_list.tags) as definitions(entry));
      if not coalesce(private.valid_project_list_values(current_list.columns, list_item."values"), false)
        or not coalesce(list_item.tags <@ tag_keys and list_item.done_tags <@ list_item.tags, false)
        or cardinality(list_item.tags) <> (select count(distinct key) from unnest(list_item.tags) as tags(key))
        or cardinality(list_item.done_tags) <> (
          select count(distinct key) from unnest(list_item.done_tags) as tags(key)
        )
        or (current_list.kind = 'candidates' and list_item.status is null)
        or (current_list.kind = 'people' and (list_item.status is not null or list_item.price is not null
          or list_item.links <> '{}'))
      then raise exception 'invalid_project'; end if;

      if target is null then
        insert into public.project_list_items (family_id, list_id, title, status, price,
          links, "values", tags, done_tags, memo, sort_order)
          values (family, current_list.id, btrim(list_item.title), list_item.status, list_item.price,
            list_item.links, list_item."values", list_item.tags, list_item.done_tags, list_item.memo,
            (select coalesce(max(sort_order) + 1, 0) from public.project_list_items
              where list_id = current_list.id))
          returning id into result;
      else
        update public.project_list_items set title = btrim(list_item.title), status = list_item.status,
          price = list_item.price, links = list_item.links, "values" = list_item."values",
          tags = list_item.tags, done_tags = array(
            select key from unnest(done_tags) as tags(key) where key = any(list_item.tags)
          ), memo = list_item.memo
          where id = target and list_id = current_list.id and family_id = family returning id into result;
      end if;

    when 'delete_list_item' then
      delete from public.project_list_items where id = target and list_id = current_list.id and family_id = family
        returning id into result;

    when 'set_list_tag_done' then
      if current_list.kind <> 'people' or coalesce(jsonb_typeof(payload->'done'), '') <> 'boolean'
        then raise exception 'invalid_project'; end if;
      update public.project_list_items set done_tags = case
        when (payload->>'done')::boolean then array_append(array_remove(done_tags, tag_key), tag_key)
        else array_remove(done_tags, tag_key) end
        where id = target and list_id = current_list.id and family_id = family and tag_key = any(tags)
        returning id into result;

    when 'reorder_list_photos' then
      if jsonb_typeof(payload->'photoIds') is distinct from 'array' or exists(
        select from jsonb_array_elements_text(payload->'photoIds') requested(id)
        where not exists(select from public.project_photos p where p.id=requested.id::uuid and p.item_id=target and p.is_ready))
        or (select count(*)<>count(distinct value) from jsonb_array_elements_text(payload->'photoIds')) then raise exception 'invalid_project'; end if;
      with requested as (select value::uuid id, ordinality-1 as position from jsonb_array_elements_text(payload->'photoIds') with ordinality),
      rest as (select p.id, row_number() over(order by p.sort_order,p.created_at,p.id)-1+jsonb_array_length(payload->'photoIds') as position
        from public.project_photos p where p.item_id=target and not exists(select from requested r where r.id=p.id)),
      ordering as (select * from requested union all select * from rest)
      update public.project_photos p set sort_order=o.position from ordering o where p.id=o.id;
      result:=target;
    when 'reserve_list_photo' then
      if current_list.kind <> 'candidates' or not exists (
        select 1 from public.project_list_items where id = target and list_id = current_list.id and family_id = family
      ) then raise exception 'project_not_found'; end if;
      if payload->>'uploadId' is null then raise exception 'invalid_project'; end if;
      select id into result from public.project_photos where item_id=target and upload_key=(payload->>'uploadId')::uuid;
      if found then return result; end if;
      if (select count(*) from public.project_photos where item_id=target)>=10 then raise exception 'invalid_photo'; end if;
      photo_id := gen_random_uuid();
      photo_path := family::text || '/' || target::text || '/' || photo_id::text;
      insert into public.project_photos (id, family_id, item_id, storage_path, thumb_path, created_by, upload_key, sort_order)
        values (photo_id, family, target, photo_path || '.jpg', photo_path || '-thumb.jpg', actor, (payload->>'uploadId')::uuid, (select coalesce(max(sort_order)+1,0) from public.project_photos where item_id=target))
        returning id into result;

    when 'finalize_list_photo' then
      select photo.id into photo_id
        from public.project_photos photo
        join public.project_list_items parent_item
          on parent_item.id = photo.item_id and parent_item.family_id = photo.family_id
        where photo.id = (payload->>'photoId')::uuid and photo.item_id = target and photo.family_id = family
          and photo.created_by = actor and parent_item.list_id = current_list.id
        for update of photo;
      if not found then raise exception 'project_not_found'; end if;
      update public.project_photos photo set is_ready = true
        where photo.id = photo_id and (
          select count(*) from storage.objects
          where bucket_id = 'project-photos' and name in (photo.storage_path, photo.thumb_path)
        ) = 2
        returning photo.id into result;
      if result is null then raise exception 'photo_upload_failed'; end if;

    when 'delete_list_photo', 'cancel_list_photo' then
      delete from public.project_photos photo using public.project_list_items parent_item
        where photo.id = (payload->>'photoId')::uuid and photo.item_id = target and photo.family_id = family
          and parent_item.id = target and parent_item.list_id = current_list.id and parent_item.family_id = family
          and (
            (operation = 'delete_list_photo' and photo.is_ready)
            or (operation = 'cancel_list_photo' and not photo.is_ready and photo.created_by = actor)
          )
        returning photo.id into result;

    else raise exception 'invalid_project';
  end case;
  if result is null then raise exception 'project_not_found'; end if;
  return result;
exception
  when data_exception or foreign_key_violation or check_violation or not_null_violation then
    raise exception 'invalid_project';
end;
$$;

create or replace function private.write_choice_candidate(payload jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  family uuid := private.current_family_id();
  operation text := payload->>'action';
  project_id_input uuid := (payload->>'projectId')::uuid;
  list_id_input uuid := (payload->>'listId')::uuid;
  target uuid := (payload->>'id')::uuid;
  person uuid;
  candidate_status text;
  vote_value text;
  candidate_list public.project_lists;
begin
  if actor is null then raise exception 'unauthorized'; end if;
  if family is null then raise exception 'family_required'; end if;
  -- Use the same lock as list writes and account withdrawal.
  perform pg_advisory_xact_lock(hashtextextended(family::text, 8));
  if not exists (select from public.memberships where user_id = actor and family_id = family)
    then raise exception 'family_required'; end if;

  select l.* into candidate_list from public.project_lists l
    join public.projects p on (p.id, p.family_id) = (l.project_id, l.family_id)
    where l.id = list_id_input and l.family_id = family and l.kind = 'candidates'
      and p.id = project_id_input and private.visible_project_list(l.id);
  if not found then raise exception 'project_not_found'; end if;

  perform 1 from public.project_decisions d where d.candidate_list_id=candidate_list.id for update;
  if operation not in ('set_candidate_vote','save_list_item') and exists(select from public.project_decisions d where d.candidate_list_id=candidate_list.id and d.status='decided') then raise exception 'invalid_project'; end if;
  if target is not null then
    select i.status into candidate_status from public.project_list_items i
      where i.id = target and i.list_id = list_id_input and i.family_id = family;
    if not found then raise exception 'project_not_found'; end if;
  end if;
  if operation = 'save_list_item' then
    if jsonb_typeof(payload->'item') is distinct from 'object' then raise exception 'invalid_project'; end if;
    return private.write_choice_list(jsonb_set(
      payload, '{item,status}', to_jsonb(coalesce(candidate_status, 'candidate'))
    ));
  end if;
  if target is null then raise exception 'project_not_found'; end if;

  case operation
    when 'set_candidate_recipient' then
      person := (payload->>'personId')::uuid;
      if jsonb_typeof(payload->'assigned') is distinct from 'boolean' or not exists (
        select from public.project_list_items p where p.id = person
          and p.family_id = family and p.list_id = candidate_list.quantity_list_id
          and candidate_list.quantity_tag_key::text = any(p.tags)
      ) then raise exception 'invalid_project'; end if;
      if (payload->>'assigned')::boolean then
        insert into public.project_candidate_recipients (family_id, list_id, candidate_id, person_id)
          values (family, list_id_input, target, person)
          on conflict (list_id, person_id) do update set candidate_id = excluded.candidate_id;
      else
        delete from public.project_candidate_recipients
          where family_id = family and list_id = list_id_input and candidate_id = target and person_id = person;
      end if;
    when 'set_candidate_vote' then
      vote_value := payload->>'vote';
      if not (payload ? 'vote') or (vote_value is not null and vote_value not in ('up', 'down'))
        then raise exception 'invalid_project'; end if;
      if vote_value is null then
        delete from public.project_candidate_votes
          where family_id = family and candidate_id = target and user_id = actor;
      else
        insert into public.project_candidate_votes (family_id, candidate_id, user_id, vote)
          values (family, target, actor, vote_value)
          on conflict (candidate_id, user_id) do update set vote = excluded.vote;
      end if;
    when 'set_candidate_status' then
      candidate_status := payload->>'status';
      if candidate_status is null or candidate_status not in ('candidate', 'selected', 'excluded')
        then raise exception 'invalid_project'; end if;
      if candidate_status='selected' and candidate_list.quantity_list_id is null and exists(select from public.project_decisions d where d.candidate_list_id=candidate_list.id) then raise exception 'invalid_project'; end if;
      if candidate_status<>'selected' then delete from public.project_candidate_recipients where candidate_id=target and family_id=family; end if;
      update public.project_list_items set status = candidate_status
        where id = target and list_id = list_id_input and family_id = family;
    else raise exception 'invalid_project';
  end case;
  return target;
end;
$$;

create or replace function private.can_access_project_photo(object_path text, uploading boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if uploading then
    perform 1 from public.project_photos photo
      join public.project_list_items item on item.id = photo.item_id and item.family_id = photo.family_id
      join public.project_lists list on list.id = item.list_id and list.family_id = item.family_id
      join public.projects project on project.id = list.project_id and project.family_id = list.family_id
      where photo.family_id = private.current_family_id() and photo.created_by = auth.uid()
        and not exists(select from public.project_decisions d where d.candidate_list_id=list.id and d.status='decided') and not photo.is_ready and object_path in (photo.storage_path, photo.thumb_path)
        and private.visible_project_list(list.id)
      for key share of photo;
    return found;
  end if;
  return exists (
    select 1 from public.project_photos photo
      join public.project_list_items item on item.id = photo.item_id and item.family_id = photo.family_id
      join public.project_lists list on list.id = item.list_id and list.family_id = item.family_id
      join public.projects project on project.id = list.project_id and project.family_id = list.family_id
      where photo.family_id = private.current_family_id()
        and photo.is_ready and object_path in (photo.storage_path, photo.thumb_path)
        and private.visible_project_list(list.id)
  );
end;
$$;

create or replace function public.write_project_choice(payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); family uuid:=private.current_family_id();
  operation text:=payload->>'action'; project uuid:=(payload->>'projectId')::uuid;
  target uuid:=(payload->>'id')::uuid; lid uuid; person uuid;
  item jsonb:=payload->'item'; quantity jsonb:=payload->'quantity';
  choice public.project_decisions; candidate_list public.project_lists;
begin
  if actor is null then raise exception 'unauthorized'; end if;
  if family is null then raise exception 'family_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(family::text,8));
  if not exists(select from public.memberships where user_id=actor and family_id=family)
    or not exists(select from public.projects where id=project and family_id=family) then raise exception 'project_not_found'; end if;
  if operation='save_task' then return public.write_project(payload); end if;
  if operation in ('save_list','delete_list','disconnect_list_quantity','save_list_item','delete_list_item','set_list_tag_done','reserve_list_photo','finalize_list_photo','cancel_list_photo','delete_list_photo','reorder_list_photos') then
    lid:=case when operation in ('save_list','delete_list','disconnect_list_quantity') then target else (payload->>'listId')::uuid end;
    if operation='delete_list' and exists(select from public.project_decisions d where d.candidate_list_id=lid and d.project_id=project and d.family_id=family) then raise exception 'invalid_project'; end if;
    if operation='save_list_item' and payload->'preserveStatus'='true'::jsonb then return private.write_choice_candidate(payload); end if;
    return private.write_choice_list(payload);
  end if;
  if operation in ('set_candidate_vote','set_candidate_status','set_candidate_recipient') then
    return private.write_choice_candidate(payload);
  end if;
  if not exists(select from public.projects where id=project and family_id=family and 'decisions'=any(modules)) then raise exception 'project_not_found'; end if;
  if operation='save_choice' and target is null then
    insert into public.project_lists(family_id,project_id,kind,name,columns,tags,sort_order)
      values(family,project,'candidates',btrim(item->>'question'),'[]','[]',
      (select coalesce(max(sort_order)+1,0) from public.project_lists where project_id=project)) returning id into lid;
    insert into public.project_decisions(family_id,project_id,question,status,options,final_choice,candidate_list_id)
      values(family,project,btrim(item->>'question'),'discussing','','',lid) returning id into target;
  end if;
  select * into choice from public.project_decisions d where d.id=target and d.project_id=project and d.family_id=family for update;
  if not found then raise exception 'project_not_found'; end if;
  select * into candidate_list from public.project_lists where id=choice.candidate_list_id;
  case operation
    when 'delete_choice' then
      if choice.status='decided' then raise exception 'invalid_project'; end if;
      delete from public.project_decisions where id=target and family_id=family;
      delete from public.project_lists where id=candidate_list.id and family_id=family;
    when 'save_choice' then
      if choice.status='decided' and payload ? 'quantity' and (
        candidate_list.quantity_list_id is distinct from (quantity->>'listId')::uuid or
        candidate_list.quantity_tag_key is distinct from (quantity->>'tagKey')::uuid) then raise exception 'invalid_project'; end if;
      if (item->>'area_id' is not null and not exists(select from public.project_areas where id=(item->>'area_id')::uuid and project_id=project and family_id=family))
        or (item->>'task_id' is not null and not exists(select from public.project_tasks where id=(item->>'task_id')::uuid and project_id=project and family_id=family)) then raise exception 'invalid_project'; end if;
      update public.project_decisions set question=btrim(item->>'question'),due_on=(item->>'due_on')::date,
        area_id=(item->>'area_id')::uuid,task_id=(item->>'task_id')::uuid where id=target;
      update public.project_lists set name=btrim(item->>'question') where id=candidate_list.id;
      if payload ? 'quantity' then
        if quantity<>'null'::jsonb and not exists(select from public.project_lists l where l.id=(quantity->>'listId')::uuid and l.project_id=project and l.family_id=family and l.kind='people'
          and l.tags @> jsonb_build_array(jsonb_build_object('key',quantity->>'tagKey'))) then raise exception 'invalid_project'; end if;
        if candidate_list.quantity_list_id is not null and quantity->>'listId' is null then
          update public.project_list_items set status='candidate' where list_id=candidate_list.id and status='selected';
        end if;
        update public.project_lists set quantity_list_id=(quantity->>'listId')::uuid, quantity_tag_key=(quantity->>'tagKey')::uuid,
          columns=case when quantity<>'null'::jsonb and not columns @> '[{"key":"00000000-0000-4000-8000-000000000001"}]'::jsonb
          then columns || '[{"key":"00000000-0000-4000-8000-000000000001","label":"배송비","type":"money","options":[]}]'::jsonb else columns end
          where id=candidate_list.id;
        delete from public.project_candidate_recipients r where r.list_id=candidate_list.id and not exists(
          select from public.project_list_items p join public.project_lists l on l.id=r.list_id
          where p.id=r.person_id and p.family_id=r.family_id and p.list_id=l.quantity_list_id and l.quantity_tag_key::text=any(p.tags));
      end if;
    when 'finish_choice' then
      if choice.status<>'discussing' then raise exception 'invalid_project'; end if;
      if candidate_list.quantity_list_id is not null then
        if payload->>'candidateId' is not null or not exists(select from public.project_list_items where list_id=candidate_list.id and status='selected') then raise exception 'invalid_project'; end if;
      elsif not exists(select from public.project_list_items where id=(payload->>'candidateId')::uuid and list_id=candidate_list.id) then raise exception 'invalid_project'; end if;
      update public.project_decisions set status='decided', selected_candidate_id=(payload->>'candidateId')::uuid,
        decided_at=greatest(clock_timestamp(),coalesce(choice.decided_at,'-infinity')+interval '1 microsecond'),decided_by=actor where id=target;
    when 'reopen_choice' then
      if choice.status<>'decided' or choice.decided_at is distinct from (payload->>'expectedDecisionAt')::timestamptz then raise exception 'state_conflict'; end if;
      update public.project_decisions set status='discussing',selected_candidate_id=null,decided_at=null,decided_by=null where id=target;
    when 'set_choice_on_hold' then
      if choice.status='decided' or jsonb_typeof(payload->'onHold') is distinct from 'boolean' then raise exception 'invalid_project'; end if;
      update public.project_decisions set status=case when (payload->>'onHold')::boolean then 'on_hold' else 'discussing' end where id=target;
    when 'save_choice_opinion' then
      if item->>'opinion' is null or char_length(item->>'opinion')>1000 or item->>'opinion' ~ E'[\r\n]' then raise exception 'invalid_project'; end if;
      if btrim(item->>'opinion')='' then delete from public.project_decision_opinions where decision_id=target and user_id=actor;
      else insert into public.project_decision_opinions(family_id,decision_id,user_id,opinion) values(family,target,actor,item->>'opinion')
        on conflict(decision_id,family_id,user_id) do update set opinion=excluded.opinion; end if;
    when 'set_choice_recipients' then
      if choice.status='decided' or jsonb_typeof(payload->'personIds') is distinct from 'array'
        or not exists(select from public.project_list_items where id=(payload->>'candidateId')::uuid and list_id=candidate_list.id and status='selected') then raise exception 'invalid_project'; end if;
      if (select count(*)<>count(distinct value) from jsonb_array_elements_text(payload->'personIds')) then raise exception 'invalid_project'; end if;
      for person in select value::uuid from jsonb_array_elements_text(payload->'personIds') loop
        if not exists(select from public.project_list_items where id=person and list_id=candidate_list.quantity_list_id and candidate_list.quantity_tag_key::text=any(tags)) then raise exception 'invalid_project'; end if;
      end loop;
      delete from public.project_candidate_recipients where list_id=candidate_list.id and candidate_id=(payload->>'candidateId')::uuid;
      for person in select value::uuid from jsonb_array_elements_text(payload->'personIds') loop
        insert into public.project_candidate_recipients(family_id,list_id,candidate_id,person_id) values(family,candidate_list.id,(payload->>'candidateId')::uuid,person)
          on conflict(list_id,person_id) do update set candidate_id=excluded.candidate_id;
      end loop;
    else raise exception 'invalid_project';
  end case;
  return target;
exception when data_exception or foreign_key_violation or check_violation or not_null_violation or unique_violation then raise exception 'invalid_project';
end $$;

create or replace function private.agent_project_read(family uuid, project_id_filter uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  project public.projects;
  today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if project_id_filter is null then
    return jsonb_build_object('projects', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'status', p.status,
        'starts_on', p.starts_on, 'target_on', p.target_on, 'modules', p.modules)
        order by p.sort_order, p.id)
      from public.projects p where p.family_id = family
    ), '[]'), 'deadlines', coalesce((
      select jsonb_agg(to_jsonb(d) - 'familyId' order by d.date, d.kind, d.id)
      from private.project_deadlines(family, today, today + 6) d
    ), '[]'));
  end if;

  select * into project from public.projects p where p.id = project_id_filter and p.family_id = family;
  if not found then raise exception 'project_not_found'; end if;
  return jsonb_build_object(
    'project', jsonb_build_object('id',project.id,'title',project.title,'description',project.description,'status',project.status,'starts_on',project.starts_on,'target_on',project.target_on,'modules',project.modules,'sort_order',project.sort_order,'budget_limit',project.budget_limit),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.display_name) order by u.id)
      from public.memberships m join public.users u on u.id = m.user_id where m.family_id = family), '[]'),
    'areas', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'sort_order',a.sort_order) order by a.sort_order, a.id)
      from public.project_areas a where a.family_id = family and a.project_id = project.id), '[]'),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'area_id',t.area_id,'title',t.title,'assignee_kind',t.assignee_kind,'assignee_id',t.assignee_id,'status',t.status,'starts_on',t.starts_on,'due_on',t.due_on,'depends_note',t.depends_note,'memo',t.memo,'completed_at',t.completed_at,'completed_by',t.completed_by)
        || jsonb_build_object('revision', md5(to_jsonb(t)::text)) order by t.due_on, t.id)
      from public.project_tasks t where t.family_id = family and t.project_id = project.id), '[]'),
    'decisions', coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'question',d.question,'status',d.status,'due_on',d.due_on,'options',d.options,'candidates',case when d.status='discussing' then coalesce((select jsonb_agg(i.title order by i.sort_order,i.id) from public.project_list_items i where i.list_id=d.candidate_list_id),'[]'::jsonb) else '[]'::jsonb end,'final_choice',coalesce((select i.title from public.project_list_items i where i.id=d.selected_candidate_id),nullif(d.final_choice,'')))
        || jsonb_build_object('opinions', coalesce((
          select jsonb_agg(jsonb_build_object('name', coalesce(u.display_name, '탈퇴한 구성원'),
            'opinion', o.opinion) order by u.display_name, o.id)
          from public.project_decision_opinions o
          left join public.memberships m on m.user_id = o.user_id and m.family_id = o.family_id
          left join public.users u on u.id = m.user_id
          where o.family_id = d.family_id and o.decision_id = d.id
        ), '[]')) order by d.due_on, d.id)
      from public.project_decisions d where d.family_id = family and d.project_id = project.id
        and 'decisions' = any(project.modules)), '[]'),
    'lists', coalesce((select jsonb_agg(jsonb_build_object(
      'name',l.name,'columns',coalesce((
        select jsonb_agg(c.definition-'key' order by c.position)
        from jsonb_array_elements(l.columns) with ordinality as c(definition,position)
      ),'[]'::jsonb),'items',coalesce((
        select jsonb_agg(jsonb_build_object('title',i.title,'price',i.price,'links',i.links,'values',coalesce((
          -- Labels need not be unique, so keep every value as a labelled entry.
          select jsonb_agg(jsonb_build_object('label',c.definition->>'label','value',i.values->(c.definition->>'key')) order by c.position)
          from jsonb_array_elements(l.columns) with ordinality as c(definition,position)
          where i.values ? (c.definition->>'key')
        ),'[]'::jsonb),'memo',i.memo) order by i.sort_order,i.id)
        from public.project_list_items i where i.list_id=l.id and i.family_id=family
      ),'[]'::jsonb)) order by l.sort_order,l.id)
      from public.project_lists l where l.project_id=project.id and l.family_id=family and l.kind='candidates'
        and 'lists'=any(project.modules)
        and not exists(select from public.project_decisions d where d.candidate_list_id=l.id)), '[]'),
    'reservations', coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'area_id',r.area_id,'title',r.title,'kind',r.kind,'status',r.status,'starts_on',r.starts_on,'ends_on',r.ends_on,'reference_no',r.reference_no,'links',r.links,'cancel_deadline',r.cancel_deadline,'payment_deadline',r.payment_deadline,'total_amount',r.total_amount,'paid_amount',r.paid_amount,'memo',r.memo,'event_id',r.event_id) order by r.starts_on, r.id)
      from public.project_reservations r where r.family_id = family and r.project_id = project.id
        and 'reservations' = any(project.modules)), '[]'),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'area_id',e.area_id,'title',e.title,'estimated_amount',e.estimated_amount,'actual_amount',e.actual_amount,'planned_on',e.planned_on,'paid_on',e.paid_on,'payer_id',e.payer_id,'memo',e.memo,'links',e.links)
        order by coalesce(e.paid_on, e.planned_on), e.id)
      from public.project_expenses e where e.family_id = family and e.project_id = project.id
        and 'budget' = any(project.modules)), '[]')
  );
end;
$$;

-- Classification is computed even when a module is hidden.
create function public.read_project_list_links(project_id_input uuid)
returns table(list_id uuid, choice_id uuid)
language sql stable security definer set search_path='' as $$
  select l.id,d.id from public.project_lists l
  left join public.project_decisions d on d.candidate_list_id=l.id and d.project_id=l.project_id and d.family_id=l.family_id
  where l.project_id=project_id_input and l.family_id=private.current_family_id()
    and private.visible_project_list(l.id);
$$;
revoke all on function public.read_project_list_links(uuid) from public,anon;
grant execute on function public.read_project_list_links(uuid) to authenticated;


notify pgrst, 'reload schema';
commit;
