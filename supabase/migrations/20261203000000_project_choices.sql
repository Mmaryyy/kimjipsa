-- PRJ: one-shot choices cutover. Run during the maintenance window.
begin;
create temporary table choices_before(table_name text primary key, refs jsonb, ids uuid[]) on commit drop;
insert into choices_before select 'projects', coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),'{}'),coalesce(array_agg(id),'{}') from public.projects;
insert into choices_before select 'project_areas', coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),'{}'),coalesce(array_agg(id),'{}') from public.project_areas;
insert into choices_before select 'project_milestones', coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),'{}'),coalesce(array_agg(id),'{}') from public.project_milestones;
insert into choices_before select 'project_tasks', coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),'{}'),coalesce(array_agg(id),'{}') from public.project_tasks;
insert into choices_before select 'project_decisions', coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),'{}'),coalesce(array_agg(id),'{}') from public.project_decisions;
insert into choices_before select 'project_decision_opinions', coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),'{}'),coalesce(array_agg(id),'{}') from public.project_decision_opinions;
insert into choices_before select 'project_lists', coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),'{}'),coalesce(array_agg(id),'{}') from public.project_lists;
insert into choices_before select 'project_list_items', coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),'{}'),coalesce(array_agg(id),'{}') from public.project_list_items;
insert into choices_before select 'project_reservations', coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),'{}'),coalesce(array_agg(id),'{}') from public.project_reservations;
insert into choices_before select 'project_itinerary', coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),'{}'),coalesce(array_agg(id),'{}') from public.project_itinerary;
insert into choices_before select 'project_expenses', coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),'{}'),coalesce(array_agg(id),'{}') from public.project_expenses;
create temporary table choices_before_counts on commit drop as select
 (select count(*) from public.project_lists where kind='candidates') as candidate_lists,
 (select count(*) from public.project_decisions) as decisions,
 (select count(*) from public.project_list_items) as items,
 (select count(*) from public.project_photos) as photos,
 (select count(*) from public.project_candidate_votes) as votes,
 (select count(*) from public.project_candidate_recipients) as recipients;

alter table public.projects add column choice_merge_notice boolean not null default false;
alter table public.project_tasks add unique(id,project_id,family_id);
alter table public.project_decisions
  add column candidate_list_id uuid unique,
  add column selected_candidate_id uuid,
  add column area_id uuid,
  add column task_id uuid unique,
  add column decided_at timestamptz,
  add column decided_by uuid references public.users(id) on delete set null,
  add foreign key (candidate_list_id, project_id, family_id) references public.project_lists(id, project_id, family_id),
  add foreign key (selected_candidate_id, candidate_list_id, family_id) references public.project_list_items(id,list_id,family_id) on delete set null (selected_candidate_id),
  add foreign key (area_id, project_id, family_id) references public.project_areas(id,project_id,family_id) on delete set null (area_id),
  add foreign key (task_id, project_id, family_id) references public.project_tasks(id,project_id,family_id) on delete set null (task_id);
alter table public.project_photos add column sort_order integer not null default 0 check (sort_order >= 0),
  add column upload_key uuid,
  add unique(item_id, upload_key);
with ordered as (select id, row_number() over(partition by item_id order by created_at,id)-1 as position from public.project_photos)
update public.project_photos p set sort_order=o.position from ordered o where p.id=o.id;

-- Preserve original rows, references and the full options text.
do $$
declare d public.project_decisions; l public.project_lists; lid uuid; cid uuid; line record; match_count integer; 
begin
  for l in select * from public.project_lists where kind='candidates' order by id loop
    insert into public.project_decisions(family_id,project_id,question,status,options,final_choice,candidate_list_id)
      values(l.family_id,l.project_id,l.name,'discussing','','',l.id);
  end loop;
  for d in select * from public.project_decisions where candidate_list_id is null order by id loop
    insert into public.project_lists(family_id,project_id,kind,name,columns,tags,sort_order)
      values(d.family_id,d.project_id,'candidates',d.question,'[]','[]',
        (select coalesce(max(sort_order)+1,0) from public.project_lists where project_id=d.project_id)) returning id into lid;
    cid:=null; match_count:=0;
    for line in select btrim(value,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') as title, ordinality from regexp_split_to_table(d.options,E'\r?\n') with ordinality as option_line(value,ordinality) where btrim(value,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')<>'' loop
      insert into public.project_list_items(family_id,list_id,title,status,links,"values",tags,done_tags,memo,sort_order)
        values(d.family_id,lid,btrim((select string_agg(ch,'' order by n) from (
          select ch,n,sum(1+(ascii(ch)>65535)::integer) over(order by n) as units
          from regexp_split_to_table(left(line.title,100),'') with ordinality as characters(ch,n)
        ) prefix where units<=100),U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'),null,'{}','{}','{}','{}','',line.ordinality-1) returning id into cid;
      if d.status='decided' and line.title=d.final_choice then match_count:=match_count+1; end if;
    end loop;
    update public.project_decisions set candidate_list_id=lid,
      selected_candidate_id=case when d.status='decided' and match_count=1 then
        (select i.id from public.project_list_items i where i.list_id=lid and i.sort_order=(
          select ordinality-1 from regexp_split_to_table(d.options,E'\r?\n') with ordinality as option_line(value,ordinality) where btrim(value,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')=d.final_choice limit 1)) end
      where id=d.id;
  end loop;
  if exists(select from public.project_decisions where candidate_list_id is null) then raise exception 'choices_migration_incomplete'; end if;
end $$;
alter table public.project_decisions alter column candidate_list_id set not null;
update public.project_list_items i set status='selected'
where status is null and exists(select from public.project_lists l where l.id=i.list_id and l.kind='candidates')
  and exists(select from public.memberships m where m.family_id=i.family_id)
  and not exists(select from public.memberships m where m.family_id=i.family_id and not exists(
    select from public.project_candidate_votes v where v.candidate_id=i.id and v.user_id=m.user_id and v.vote='up'));
update public.projects set choice_merge_notice=(('decisions'=any(modules)) <> ('lists'=any(modules))),
  modules=case when 'lists'=any(modules) and not('decisions'=any(modules)) then array_append(modules,'decisions') else modules end;


create function private.write_choice_list(payload jsonb) returns uuid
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
    and (case when coalesce(current_list.kind,item->>'kind')='candidates' then 'decisions' else 'lists' end)=any(p.modules)) then raise exception 'project_not_found'; end if;
  if current_list.kind='candidates' then
    perform 1 from public.project_decisions d where d.candidate_list_id=current_list.id for update;
    if exists(select from public.project_decisions d where d.candidate_list_id=current_list.id and d.status='decided') and not (operation='save_list_item' and payload->'preserveStatus'='true'::jsonb) then raise exception 'invalid_project'; end if;
  end if;
  if operation in ('reserve_list_photo','finalize_list_photo','delete_list_photo','cancel_list_photo','reorder_list_photos') then
    perform 1 from public.project_list_items i where i.id=target and i.list_id=current_list.id and i.family_id=family for update;
    if not found or current_list.kind<>'candidates' then raise exception 'project_not_found'; end if;
  end if;
  if operation='save_list_item' and item->>'status'='selected' and current_list.quantity_list_id is null and not exists(select from public.project_list_items where id=target and list_id=current_list.id and status='selected') then raise exception 'invalid_project'; end if;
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
        update public.project_lists set name = btrim(list.name), columns = list.columns, tags = list.tags,
          quantity_list_id = list.quantity_list_id, quantity_tag_key = list.quantity_tag_key
          where id = target and family_id = family returning id into result;
      end if;

    when 'delete_list' then
      update public.project_lists set quantity_list_id = null, quantity_tag_key = null
        where quantity_list_id = target and family_id = family;
      delete from public.project_lists where id = target and family_id = family returning id into result;

    when 'disconnect_list_quantity' then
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
revoke all on function private.write_choice_list(jsonb) from public,anon,authenticated;

create function private.write_choice_candidate(payload jsonb) returns uuid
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
      and p.id = project_id_input and 'decisions' = any(p.modules);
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
      if candidate_status='selected' and candidate_list.quantity_list_id is null then raise exception 'invalid_project'; end if;
      if candidate_status<>'selected' then delete from public.project_candidate_recipients where candidate_id=target and family_id=family; end if;
      update public.project_list_items set status = candidate_status
        where id = target and list_id = list_id_input and family_id = family;
    else raise exception 'invalid_project';
  end case;
  return target;
end;
$$;
revoke all on function private.write_choice_candidate(jsonb) from public,anon,authenticated;

create or replace function public.write_project_module(payload jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  family uuid := private.current_family_id();
  action text := payload->>'action';
  item jsonb := payload->'item';
  parent_id uuid;
  target_id uuid;
  module text;
  result_id uuid;
  field text;
  decision public.project_decisions;
  reservation public.project_reservations;
  stop public.project_itinerary;
  member_opinion public.project_decision_opinions;
  opinion_item jsonb;
  linked_id uuid;
  event_title text;
  event_place text;
  event_memo text;
  event_start date;
  event_end date;
  category_id uuid;
begin
  if action in ('save_decision','delete_decision') then raise exception 'choices_reload_required'; end if;
  if caller is null then raise exception 'unauthorized'; end if;
  if family is null then raise exception 'family_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(family::text, 8));
  if not exists (select from public.memberships where user_id = caller and family_id = family)
    then raise exception 'family_required'; end if;

  parent_id := (payload->>'projectId')::uuid;
  target_id := (payload->>'id')::uuid;
  module := case action
    when 'save_decision' then 'decisions'
    when 'delete_decision' then 'decisions'
    when 'save_reservation' then 'reservations'
    when 'delete_reservation' then 'reservations'
    when 'save_itinerary' then 'itinerary'
    when 'delete_itinerary' then 'itinerary'
    when 'add_project_event' then payload->>'source'
  end;
  if module is null or module not in ('decisions', 'reservations', 'itinerary', 'milestones')
    then raise exception 'invalid_project'; end if;
  if not exists (
    select from public.projects where id = parent_id and family_id = family
      and (module = 'milestones' or module = any(modules))
  ) then raise exception 'project_not_found'; end if;

  if action in ('save_decision', 'save_reservation', 'save_itinerary') then
    if jsonb_typeof(item) is distinct from 'object' then raise exception 'invalid_project'; end if;
    foreach field in array (case action
      when 'save_decision' then array['question', 'status', 'options', 'final_choice']
      when 'save_reservation' then array['title', 'kind', 'status', 'reference_no', 'memo']
      else array['title', 'place', 'memo']
    end) loop
      if jsonb_typeof(item->field) is distinct from 'string' then raise exception 'invalid_project'; end if;
    end loop;
    if action <> 'save_decision' then
      if jsonb_typeof(item->'links') is distinct from 'array' then raise exception 'invalid_project'; end if;
      if exists (select from jsonb_array_elements(item->'links') as link where jsonb_typeof(link) <> 'string')
        then raise exception 'invalid_project'; end if;
    end if;
    foreach field in array array['due_on', 'starts_on', 'ends_on', 'cancel_deadline', 'payment_deadline'] loop
      if item->>field is not null and (
        jsonb_typeof(item->field) <> 'string' or item->>field !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      ) then raise exception 'invalid_project'; end if;
    end loop;
  end if;

  case action
    when 'save_decision' then
      decision := jsonb_populate_record(null::public.project_decisions, item);
      if target_id is null then
        insert into public.project_decisions (family_id, project_id, question, status, due_on, options, final_choice)
          values (family, parent_id, btrim(decision.question), decision.status, decision.due_on,
            decision.options, decision.final_choice) returning id into result_id;
      else
        update public.project_decisions set question = btrim(decision.question), status = decision.status,
          due_on = decision.due_on, options = decision.options, final_choice = decision.final_choice
          where id = target_id and project_id = parent_id and family_id = family returning id into result_id;
      end if;
      if result_id is null then raise exception 'project_not_found'; end if;
      if jsonb_typeof(item->'opinions') is distinct from 'array' then raise exception 'invalid_project'; end if;
      for opinion_item in select value from jsonb_array_elements(item->'opinions') loop
        if jsonb_typeof(opinion_item->'opinion') is distinct from 'string'
          or length(opinion_item->>'opinion') > 1000
          or jsonb_typeof(opinion_item->'user_id') is distinct from 'string'
          then raise exception 'invalid_project'; end if;
        member_opinion := jsonb_populate_record(null::public.project_decision_opinions, opinion_item);
        if not exists (
          select from public.memberships where family_id = family and user_id = member_opinion.user_id
        ) then raise exception 'invalid_project'; end if;
        if btrim(member_opinion.opinion) = '' then
          delete from public.project_decision_opinions
            where family_id = family and decision_id = result_id and user_id = member_opinion.user_id;
        else
          insert into public.project_decision_opinions (family_id, decision_id, user_id, opinion)
            values (family, result_id, member_opinion.user_id, btrim(member_opinion.opinion))
            on conflict (decision_id, family_id, user_id) do update set opinion = excluded.opinion;
        end if;
      end loop;
    when 'delete_decision' then
      delete from public.project_decisions where id = target_id and project_id = parent_id and family_id = family
        returning id into result_id;
    when 'save_reservation' then
      foreach field in array array['total_amount', 'paid_amount'] loop
        if item->>field is not null and jsonb_typeof(item->field) <> 'number'
          then raise exception 'invalid_project'; end if;
      end loop;
      reservation := jsonb_populate_record(null::public.project_reservations, item);
      if target_id is null then
        insert into public.project_reservations (family_id, project_id, area_id, title, kind, status, starts_on,
          ends_on, reference_no, links, cancel_deadline, payment_deadline, total_amount, paid_amount, memo)
          values (family, parent_id, reservation.area_id, btrim(reservation.title), reservation.kind,
            reservation.status, reservation.starts_on, reservation.ends_on, reservation.reference_no,
            reservation.links, reservation.cancel_deadline, reservation.payment_deadline, reservation.total_amount,
            reservation.paid_amount, reservation.memo) returning id into result_id;
      else
        update public.project_reservations set area_id = reservation.area_id, title = btrim(reservation.title),
          kind = reservation.kind, status = reservation.status, starts_on = reservation.starts_on,
          ends_on = reservation.ends_on, reference_no = reservation.reference_no, links = reservation.links,
          cancel_deadline = reservation.cancel_deadline, payment_deadline = reservation.payment_deadline,
          total_amount = reservation.total_amount, paid_amount = reservation.paid_amount, memo = reservation.memo
          where id = target_id and project_id = parent_id and family_id = family returning id into result_id;
      end if;
    when 'delete_reservation' then
      delete from public.project_reservations where id = target_id and project_id = parent_id and family_id = family
        returning id into result_id;
    when 'save_itinerary' then
      stop := jsonb_populate_record(null::public.project_itinerary, item);
      if target_id is null then
        insert into public.project_itinerary (family_id, project_id, starts_on, ends_on, place, title, links, memo)
          values (family, parent_id, stop.starts_on, stop.ends_on, stop.place, btrim(stop.title), stop.links, stop.memo)
          returning id into result_id;
      else
        update public.project_itinerary set starts_on = stop.starts_on, ends_on = stop.ends_on,
          place = stop.place, title = btrim(stop.title), links = stop.links, memo = stop.memo
          where id = target_id and project_id = parent_id and family_id = family returning id into result_id;
      end if;
    when 'delete_itinerary' then
      delete from public.project_itinerary where id = target_id and project_id = parent_id and family_id = family
        returning id into result_id;
    when 'add_project_event' then
      -- Match account withdrawal's lock order and serialize with schedule visibility/deletion.
      perform pg_advisory_xact_lock(hashtextextended(family::text, 3));
      case module
        when 'milestones' then
          select title, memo, starts_on, ends_on, event_id into event_title, event_memo, event_start, event_end, linked_id
            from public.project_milestones where id = target_id and project_id = parent_id and family_id = family;
        when 'reservations' then
          select title, memo, starts_on, ends_on, event_id into event_title, event_memo, event_start, event_end, linked_id
            from public.project_reservations where id = target_id and project_id = parent_id and family_id = family;
        when 'itinerary' then
          select title, memo, place, starts_on, ends_on, event_id
            into event_title, event_memo, event_place, event_start, event_end, linked_id
            from public.project_itinerary where id = target_id and project_id = parent_id and family_id = family;
        else raise exception 'invalid_project';
      end case;
      if event_title is null then raise exception 'project_not_found'; end if;
      if linked_id is not null then return target_id; end if;
      if event_start is null then raise exception 'invalid_project'; end if;
      select id into category_id from public.event_categories where family_id = family and name = '기타';
      linked_id := public.save_event(null, event_title, coalesce(event_place, ''), event_memo, category_id,
        'shared', event_start, coalesce(event_end, event_start), null, null, true);
      case module
        when 'milestones' then
          update public.project_milestones set event_id = linked_id
            where id = target_id and project_id = parent_id and family_id = family returning id into result_id;
        when 'reservations' then
          update public.project_reservations set event_id = linked_id
            where id = target_id and project_id = parent_id and family_id = family returning id into result_id;
        when 'itinerary' then
          update public.project_itinerary set event_id = linked_id
            where id = target_id and project_id = parent_id and family_id = family returning id into result_id;
      end case;
    else raise exception 'invalid_project';
  end case;
  if result_id is null then raise exception 'project_not_found'; end if;
  return result_id;
exception
  when data_exception or foreign_key_violation or check_violation or not_null_violation then
    raise exception 'invalid_project';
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
        and 'decisions' = any(project.modules)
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
        and 'decisions' = any(project.modules)
  );
end;
$$;

create function public.write_project_choice(payload jsonb) returns uuid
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
  if operation in ('save_list','delete_list','disconnect_list_quantity','save_list_item','delete_list_item','set_list_tag_done') then
    lid:=case when operation in ('save_list','delete_list','disconnect_list_quantity') then target else (payload->>'listId')::uuid end;
    if (operation='save_list' and target is null and item->>'kind'='people') or exists(select from public.project_lists where id=lid and project_id=project and family_id=family and kind='people') then
      return private.write_choice_list(payload);
    end if;
  end if;
  if not exists(select from public.projects where id=project and family_id=family and 'decisions'=any(modules)) then raise exception 'project_not_found'; end if;
  if operation in ('save_list','delete_list','disconnect_list_quantity','save_list_item','delete_list_item','reserve_list_photo','finalize_list_photo','cancel_list_photo','delete_list_photo','reorder_list_photos') then
    lid:=case when operation in ('save_list','delete_list','disconnect_list_quantity') then target else (payload->>'listId')::uuid end;
    if not exists(select from public.project_decisions d where d.candidate_list_id=lid and d.project_id=project and d.family_id=family) then raise exception 'project_not_found'; end if;
    if operation='delete_list' then raise exception 'invalid_project'; end if;
    if operation='save_list_item' and payload->'preserveStatus'='true'::jsonb then return private.write_choice_candidate(payload); end if;
    return private.write_choice_list(payload);
  end if;
  if operation in ('set_candidate_vote','set_candidate_status','set_candidate_recipient') then
    return private.write_choice_candidate(payload);
  end if;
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
revoke all on function public.write_project_choice(jsonb) from public,anon;
grant execute on function public.write_project_choice(jsonb) to authenticated;

-- Old list writes remain available for rosters. Candidate writes require the new boundary.
create or replace function public.write_project_list(payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
begin
  if payload->'item'->>'kind'='candidates' or exists(select from public.project_lists where
    id=coalesce((payload->>'listId')::uuid,(payload->>'id')::uuid) and kind='candidates') then raise exception 'choices_reload_required'; end if;
  return private.write_choice_list(payload);
end $$;
create or replace function public.write_project_candidate(payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
begin raise exception 'choices_reload_required'; end $$;

create or replace function public.write_project(payload jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  family uuid := private.current_family_id();
  action text := payload->>'action';
  item jsonb := payload->'item';
  target_id uuid;
  parent_id uuid;
  area_ref uuid;
  assignee uuid;
  next_status text;
  field text;
  result_id uuid;
  area_count integer;
begin
  if caller is null then raise exception 'unauthorized'; end if;
  if family is null then raise exception 'family_required'; end if;
  -- Withdrawal uses this lock before removing the membership.
  perform pg_advisory_xact_lock(hashtextextended(family::text, 8));
  if not exists(select 1 from public.memberships where user_id = caller and family_id = family)
    then raise exception 'family_required'; end if;

  target_id := (payload->>'id')::uuid;
  parent_id := (payload->>'projectId')::uuid;
  area_ref := (item->>'area_id')::uuid;
  assignee := (item->>'assignee_id')::uuid;
  if action='save_project' and payload->'choicesContract' is distinct from 'true'::jsonb then raise exception 'choices_reload_required'; end if;
  if action in ('save_project', 'save_area', 'save_milestone', 'save_task') then
    if jsonb_typeof(item) is distinct from 'object' then raise exception 'invalid_project'; end if;
    foreach field in array (case action
      when 'save_project' then array['title', 'description', 'status']
      when 'save_area' then array['name']
      when 'save_milestone' then array['title', 'memo']
      else array['title', 'assignee_kind', 'status', 'depends_note', 'memo']
    end) loop
      if jsonb_typeof(item->field) is distinct from 'string' then raise exception 'invalid_project'; end if;
    end loop;
    foreach field in array array['starts_on', 'target_on', 'ends_on', 'due_on'] loop
      if item->>field is not null and (
        jsonb_typeof(item->field) <> 'string' or item->>field !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      ) then raise exception 'invalid_project'; end if;
    end loop;
    if (action = 'save_project' and jsonb_typeof(item->'modules') is distinct from 'array')
      or (action = 'save_area' and item ? 'sort_order' and jsonb_typeof(item->'sort_order') <> 'number')
      or (action = 'save_milestone' and jsonb_typeof(item->'is_tentative') is distinct from 'boolean')
      then raise exception 'invalid_project'; end if;
  end if;

  if action = 'save_project' then
    if target_id is null then
      insert into public.projects
        (family_id, title, description, starts_on, target_on, status, modules, created_by, sort_order)
      values (family, btrim(item->>'title'), item->>'description', (item->>'starts_on')::date,
        (item->>'target_on')::date, item->>'status', array(select jsonb_array_elements_text(item->'modules')),
        caller, (select coalesce(max(sort_order), 0) + 1 from public.projects where family_id = family))
      returning id into result_id;
    else
      update public.projects set title = btrim(item->>'title'), description = item->>'description',
        starts_on = (item->>'starts_on')::date, target_on = (item->>'target_on')::date, status = item->>'status',
        modules = array(select jsonb_array_elements_text(item->'modules'))
      where id = target_id and family_id = family returning id into result_id;
    end if;
  elsif action = 'delete_project' then
    delete from public.projects where id = target_id and family_id = family returning id into result_id;
  else
    if not exists(select 1 from public.projects where id = parent_id and family_id = family)
      then raise exception 'project_not_found'; end if;
    if area_ref is not null and not exists(
      select 1 from public.project_areas where id = area_ref and project_id = parent_id and family_id = family
    ) then raise exception 'invalid_project'; end if;

    case action
      when 'save_area' then
        if target_id is null then
          insert into public.project_areas (family_id, project_id, name, sort_order)
          values (family, parent_id, btrim(item->>'name'), coalesce(
            (item->>'sort_order')::integer,
            (select least(coalesce(max(sort_order), 0)::bigint + 1, 2147483647)
              from public.project_areas where project_id = parent_id and family_id = family)
          ))
          returning id into result_id;
        else
          update public.project_areas set name = btrim(item->>'name'),
            sort_order = coalesce((item->>'sort_order')::integer, sort_order)
          where id = target_id and project_id = parent_id and family_id = family returning id into result_id;
        end if;
      when 'reorder_areas' then
        if jsonb_typeof(payload->'areaIds') is distinct from 'array'
          then raise exception 'invalid_project'; end if;
        select count(*) into area_count from public.project_areas
          where project_id = parent_id and family_id = family;
        if area_count = 0 or area_count <> jsonb_array_length(payload->'areaIds')
          then raise exception 'invalid_project'; end if;

        update public.project_areas as area
        set sort_order = requested.position - 1
        from jsonb_array_elements_text(payload->'areaIds') with ordinality as requested(id, position)
        where area.id = requested.id::uuid and area.project_id = parent_id and area.family_id = family;
        get diagnostics area_count = row_count;
        if area_count <> jsonb_array_length(payload->'areaIds')
          then raise exception 'invalid_project'; end if;
        result_id := parent_id;
      when 'delete_area' then
        delete from public.project_areas where id = target_id and project_id = parent_id and family_id = family
          returning id into result_id;
      when 'save_milestone' then
        if target_id is null then
          insert into public.project_milestones
            (family_id, project_id, area_id, title, starts_on, ends_on, is_tentative, memo)
          values (family, parent_id, area_ref, btrim(item->>'title'), (item->>'starts_on')::date,
            (item->>'ends_on')::date, (item->>'is_tentative')::boolean, item->>'memo')
          returning id into result_id;
        else
          update public.project_milestones set area_id = area_ref, title = btrim(item->>'title'),
            starts_on = (item->>'starts_on')::date, ends_on = (item->>'ends_on')::date,
            is_tentative = (item->>'is_tentative')::boolean, memo = item->>'memo'
          where id = target_id and project_id = parent_id and family_id = family returning id into result_id;
        end if;
      when 'delete_milestone' then
        delete from public.project_milestones where id = target_id and project_id = parent_id and family_id = family
          returning id into result_id;
      when 'save_task' then
        if assignee is not null and not exists(
          select 1 from public.memberships where user_id = assignee and family_id = family
        ) then raise exception 'invalid_project'; end if;
        next_status := item->>'status';
        if target_id is null then
          insert into public.project_tasks
            (family_id, project_id, area_id, title, assignee_kind, assignee_id, status, starts_on, due_on,
              depends_note, memo, completed_by, completed_at)
          values (family, parent_id, area_ref, btrim(item->>'title'), item->>'assignee_kind', assignee, next_status,
            (item->>'starts_on')::date, (item->>'due_on')::date, item->>'depends_note', item->>'memo',
            case when next_status = 'done' then caller end, case when next_status = 'done' then now() end)
          returning id into result_id;
        else
          update public.project_tasks set area_id = area_ref, title = btrim(item->>'title'),
            assignee_kind = item->>'assignee_kind', assignee_id = assignee, status = next_status,
            starts_on = (item->>'starts_on')::date, due_on = (item->>'due_on')::date,
            depends_note = item->>'depends_note', memo = item->>'memo',
            completed_by = case
              when next_status is distinct from 'done' then null
              when status = 'done' then completed_by
              else caller
            end,
            completed_at = case when next_status = 'done' then coalesce(completed_at, now()) end
          where id = target_id and project_id = parent_id and family_id = family returning id into result_id;
        end if;
      when 'set_task_done' then
        if jsonb_typeof(payload->'done') is distinct from 'boolean'
          then raise exception 'invalid_project'; end if;
        if (payload->>'done')::boolean then
          update public.project_tasks set status = 'done',
            completed_by = case when status = 'done' then completed_by else caller end,
            completed_at = coalesce(completed_at, now())
          where id = target_id and project_id = parent_id and family_id = family returning id into result_id;
        else
          update public.project_tasks set status = case when status = 'done' then 'todo' else status end,
            completed_by = null, completed_at = null
          where id = target_id and project_id = parent_id and family_id = family returning id into result_id;
        end if;
      when 'delete_task' then
        delete from public.project_tasks where id = target_id and project_id = parent_id and family_id = family
          returning id into result_id;
      else raise exception 'invalid_project';
    end case;
  end if;
  if result_id is null then raise exception 'project_not_found'; end if;
  if action='save_task' and payload ? 'choiceId' then
    perform 1 from public.project_decisions where project_id=parent_id and family_id=family
      and (task_id=result_id or id=(payload->>'choiceId')::uuid) order by id for update;
    if payload->>'choiceId' is not null and not exists(select from public.project_decisions d join public.projects p on p.id=d.project_id
      where d.id=(payload->>'choiceId')::uuid and d.project_id=parent_id and d.family_id=family and 'decisions'=any(p.modules)
        and (d.task_id is null or d.task_id=result_id)) then raise exception 'invalid_project'; end if;
    update public.project_decisions set task_id=null where task_id=result_id and family_id=family;
    update public.project_decisions set task_id=result_id where id=(payload->>'choiceId')::uuid and family_id=family;
  end if;
  return result_id;
exception
  when data_exception or foreign_key_violation or check_violation or not_null_violation then
    raise exception 'invalid_project';
end;
$$;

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

create function private.visible_project_list(target_list uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.project_lists l join public.projects p on p.id=l.project_id and p.family_id=l.family_id
   where l.id=target_list and l.family_id=private.current_family_id() and
     (case when l.kind='candidates' then 'decisions' else 'lists' end)=any(p.modules));
$$;
revoke all on function private.visible_project_list(uuid) from public,anon;
grant execute on function private.visible_project_list(uuid) to authenticated;
alter policy project_lists_read on public.project_lists using (family_id=(select private.current_family_id()) and private.visible_project_list(id));
alter policy project_list_items_read on public.project_list_items using (family_id=(select private.current_family_id()) and private.visible_project_list(list_id));
alter policy project_photos_read on public.project_photos using (family_id=(select private.current_family_id()) and is_ready and exists(select from public.project_list_items i where i.id=item_id and private.visible_project_list(i.list_id)));
alter policy project_candidate_votes_read on public.project_candidate_votes using (family_id=(select private.current_family_id()) and exists(select from public.project_list_items i where i.id=candidate_id and private.visible_project_list(i.list_id)));
alter policy project_candidate_recipients_read on public.project_candidate_recipients using (family_id=(select private.current_family_id()) and private.visible_project_list(list_id));
create or replace function public.write_project_decision_opinion(payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
begin raise exception 'choices_reload_required'; end $$;
alter policy project_decisions_read_family on public.project_decisions using(family_id=(select private.current_family_id()) and private.visible_project_list(candidate_list_id));
alter policy project_decision_opinions_read_family on public.project_decision_opinions using(family_id=(select private.current_family_id()) and exists(select from public.project_decisions d where d.id=decision_id));
create or replace function private.project_deadlines(family uuid, first_day date, last_day date)
returns table (
  id uuid, "familyId" uuid, "projectId" uuid, "projectTitle" text, title text,
  kind text, date date, "assigneeKind" text, "assigneeId" uuid
) language sql stable set search_path = '' as $$
  select t.id, p.family_id, p.id, p.title, t.title, 'task', t.due_on, t.assignee_kind, t.assignee_id
  from public.projects p join public.project_tasks t on t.project_id = p.id and t.family_id = p.family_id
  where (family is null or p.family_id = family) and p.status = 'active'
    and t.status <> 'done' and t.due_on between first_day and last_day
  union all
  select d.id, p.family_id, p.id, p.title, d.question, 'decision', d.due_on, null, null
  from public.projects p join public.project_decisions d on d.project_id = p.id and d.family_id = p.family_id
  where (family is null or p.family_id = family) and p.status = 'active' and 'decisions' = any(p.modules)
    and d.status = 'discussing' and d.due_on between first_day and last_day
  union all
  select r.id, p.family_id, p.id, p.title, r.title, cutoff.kind, cutoff.date, null, null
  from public.projects p join public.project_reservations r on r.project_id = p.id and r.family_id = p.family_id
  cross join lateral (values
    ('reservation_cancel', r.cancel_deadline),
    ('reservation_payment', case when coalesce(r.total_amount, 0) > coalesce(r.paid_amount, 0)
      then r.payment_deadline end)
  ) cutoff(kind, date)
  where (family is null or p.family_id = family) and p.status = 'active' and 'reservations' = any(p.modules)
    and r.status <> 'cancelled' and cutoff.date between first_day and last_day;
$$;
do $$
declare snapshot record; after_refs jsonb; remaining bigint;
begin
 for snapshot in select * from choices_before loop
   execute format('select coalesce(jsonb_object_agg(id,source_ref) filter(where source_ref is not null),''{}''),count(*) filter(where id=any($1)) from public.%I',snapshot.table_name)
     into after_refs,remaining using snapshot.ids;
   if after_refs is distinct from snapshot.refs or remaining<>cardinality(snapshot.ids) then raise exception 'choices_provenance_mismatch: %',snapshot.table_name; end if;
 end loop;
 if (select count(*) from public.project_decisions)<>(select decisions+candidate_lists from choices_before_counts)
    or (select count(*) from public.project_lists where kind='candidates')<>(select candidate_lists+decisions from choices_before_counts)
    or (select count(*) from public.project_list_items)<>(select items from choices_before_counts)+(select count(*) from public.project_decisions d cross join lateral regexp_split_to_table(d.options,E'\r?\n') as option_line(value) where d.id=any((select ids from choices_before where table_name='project_decisions')::uuid[]) and btrim(option_line.value,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')<>'')
    or (select count(*) from public.project_photos)<>(select photos from choices_before_counts)
    or (select count(*) from public.project_candidate_votes)<>(select votes from choices_before_counts)
    or (select count(*) from public.project_candidate_recipients)<>(select recipients from choices_before_counts)
    or exists(select from public.project_decisions d join public.project_lists l on l.id=d.candidate_list_id where l.kind<>'candidates') then raise exception 'choices_count_mismatch'; end if;
end $$;
create or replace function public.agent_cleanup(worker_secret text, operation text, input jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare expected text; result jsonb; session record;
begin
  select decrypted_secret into expected from vault.decrypted_secrets where name='cron_secret';
  if expected is null or expected='' or worker_secret is distinct from expected then raise exception 'forbidden'; end if;
  if operation='list' then
    delete from public.project_photos where not is_ready and created_at<now()-interval '1 hour';
    for session in select family_id,viewer_id from public.chat_messages where visibility='private'
      group by family_id,viewer_id having max(created_at)<=now()-interval '1 hour'
      order by family_id,viewer_id loop
      perform private.expire_chat(session.family_id,session.viewer_id);
    end loop;
    update public.receipt_imports set status='expired',version=version+1 where status='draft' and expires_at<=now();
    delete from public.chat_messages where visibility='shared' and created_at<now()-interval '90 days';
    delete from pgmq.q_family_agent_jobs q where not exists(select 1 from public.agent_runs r
      where r.queue_message_id=q.msg_id and r.status in ('queued','running','unknown'));
    select coalesce(jsonb_agg(x.path),'[]') into result from (
      select path from private.agent_file_deletions union
      select path from public.chat_attachments where expires_at<=now() and deleted_at is null limit 100
    ) x;
    return result;
  elsif operation='deleted' then
    update public.chat_attachments set status='deleted',deleted_at=now() where path in(select jsonb_array_elements_text(input->'paths')) and expires_at<=now();
    delete from private.agent_file_deletions where path in(select jsonb_array_elements_text(input->'paths'));
  else raise exception 'invalid_chat'; end if;
  return 'null';
end $$;
notify pgrst, 'reload schema';
commit;
