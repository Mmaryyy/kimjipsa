BEGIN;

-- PRJ-04/05. Preserve the original values and defer standalone choices in hidden modules.
create table private.project_choice_conversion (
  -- Retain the original ID even if the live choice is deleted.
  choice_id uuid primary key,
  task_id uuid not null,
  old_choice jsonb not null,
  old_task jsonb
);
revoke all on private.project_choice_conversion from public,anon,authenticated;

create function private.convert_project_choices(parent uuid, family uuid)
returns void language plpgsql set search_path = '' as $$
declare
  decision public.project_decisions;
  task public.project_tasks;
  old_task jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(family::text,8));
  for decision in select d.* from public.project_decisions d
    where d.project_id=parent and d.family_id=family
      and not exists(select from private.project_choice_conversion c where c.choice_id=d.id)
    order by d.id for update
  loop
    old_task := null;
    if decision.task_id is null then
      insert into public.project_tasks(family_id,project_id,title,area_id,due_on,status,completed_at,completed_by)
      values(family,parent,decision.question,decision.area_id,
        case when decision.status <> 'decided' or decision.decided_at is not null then decision.due_on end,
        case when decision.status='decided' and decision.decided_at is not null then 'done'
          when decision.status in ('decided','on_hold') then 'on_hold' else 'todo' end,
        case when decision.status='decided' then decision.decided_at end,
        case when decision.status='decided' and decision.decided_at is not null then decision.decided_by end)
      returning * into task;
    else
      select t.* into strict task from public.project_tasks t
      where (t.id,t.project_id,t.family_id)=(decision.task_id,parent,family) for update;
      old_task := to_jsonb(task);
      update public.project_tasks set area_id=coalesce(task.area_id,decision.area_id),
        due_on=coalesce(task.due_on,case when task.starts_on is null or decision.due_on >= task.starts_on then decision.due_on end)
      where id=task.id returning * into task;
    end if;
    insert into private.project_choice_conversion values(decision.id,task.id,to_jsonb(decision),old_task);
    update public.project_decisions set task_id=task.id,question=task.title,area_id=task.area_id,due_on=task.due_on where id=decision.id;
    update public.project_lists set name=task.title where id=decision.candidate_list_id;
  end loop;
end $$;
revoke all on function private.convert_project_choices(uuid,uuid) from public,anon,authenticated;
do $$
declare project record;
begin
  for project in select id,family_id from public.projects where 'decisions'=any(modules) order by family_id,id loop
    perform private.convert_project_choices(project.id,project.family_id);
  end loop;
end $$;

create function private.convert_enabled_project_choices()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if 'decisions'=any(new.modules) and not ('decisions'=any(old.modules)) then
    perform private.convert_project_choices(new.id,new.family_id);
  end if;
  return new;
end $$;
create trigger convert_enabled_project_choices after update of modules on public.projects
for each row execute function private.convert_enabled_project_choices();

create function private.sync_project_task_choice()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' then
    if pg_trigger_depth()=1 and exists(select from public.projects where id=old.project_id and family_id=old.family_id)
      and exists(select from public.project_decisions where task_id=old.id) then
      raise exception 'project_task_has_choice';
    end if;
    return old;
  end if;
  if (new.title,new.area_id,new.due_on) is distinct from (old.title,old.area_id,old.due_on) then
    update public.project_decisions set question=new.title,area_id=new.area_id,due_on=new.due_on where task_id=new.id;
    update public.project_lists l set name=new.title
    where exists(select from public.project_decisions d where d.task_id=new.id and d.candidate_list_id=l.id);
  end if;
  return new;
end $$;
create trigger sync_project_task_choice after update of title,area_id,due_on on public.project_tasks
for each row execute function private.sync_project_task_choice();
create trigger protect_project_task_choice before delete on public.project_tasks
for each row execute function private.sync_project_task_choice();

create function private.keep_project_choice_task()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.task_id is not null and new.task_id is distinct from old.task_id
    and exists(select from public.projects where id=old.project_id and family_id=old.family_id) then
    raise exception 'choices_reload_required';
  end if;
  return new;
end $$;
create trigger keep_project_choice_task before update of task_id on public.project_decisions
for each row execute function private.keep_project_choice_task();

create or replace function public.write_project_choice(payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); family uuid:=private.current_family_id();
  operation text:=payload->>'action'; project uuid:=(payload->>'projectId')::uuid;
  target uuid:=(payload->>'id')::uuid; lid uuid; person uuid;
  item jsonb:=payload->'item'; quantity jsonb:=payload->'quantity';
  task public.project_tasks;
  choice public.project_decisions; candidate_list public.project_lists;
begin
  if actor is null then raise exception 'unauthorized'; end if;
  if family is null then raise exception 'family_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(family::text,8));
  if not exists(select from public.memberships where user_id=actor and family_id=family)
    or not exists(select from public.projects where id=project and family_id=family) then raise exception 'project_not_found'; end if;
  if operation='save_task' then
    if payload ? 'choiceId' then raise exception 'choices_reload_required'; end if;
    return public.write_project(payload);
  end if;
  if operation='save_choice' then
    if payload->'projectUnifyContract' is distinct from 'true'::jsonb then raise exception 'choices_reload_required'; end if;
    select t.* into task from public.project_tasks t
    where (t.id,t.project_id,t.family_id)=(
      case when target is null then (item->>'task_id')::uuid else
        (select task_id from public.project_decisions where id=target and project_id=project and family_id=family)
      end,project,family);
    if not found then raise exception 'invalid_project'; end if;
    if target is null and exists(select from public.project_decisions where task_id=task.id) then raise exception 'state_conflict'; end if;
    item := jsonb_build_object('question',task.title,'due_on',task.due_on,'area_id',task.area_id,'task_id',task.id);
  end if;
  if operation in ('save_list','delete_list','disconnect_list_quantity','save_list_item','delete_list_item','set_list_tag_done','reserve_list_photo','finalize_list_photo','cancel_list_photo','delete_list_photo','reorder_list_photos') then
    lid:=case when operation in ('save_list','delete_list','disconnect_list_quantity') then target else (payload->>'listId')::uuid end;
    if operation='delete_list' and exists(select from public.project_decisions d where d.candidate_list_id=lid and d.project_id=project and d.family_id=family) then raise exception 'invalid_project'; end if;
    if operation='save_list_item' and exists(select from public.project_lists
      where id=lid and project_id=project and family_id=family and kind='candidates')
      and not exists(select from public.project_decisions
      where candidate_list_id=lid and project_id=project and family_id=family) then
      payload := jsonb_set(payload,'{item,price}',coalesce(
        (select to_jsonb(price) from public.project_list_items where id=target and list_id=lid and family_id=family),'null'));
      return private.write_choice_candidate(payload);
    end if;
    if operation='save_list_item' and payload->'preserveStatus'='true'::jsonb then return private.write_choice_candidate(payload); end if;
    return private.write_choice_list(payload);
  end if;
  if operation in ('set_candidate_vote','set_candidate_status','set_candidate_recipient') then
    if not exists(select from public.project_decisions
      where candidate_list_id=(payload->>'listId')::uuid and project_id=project and family_id=family) then
      raise exception 'choices_reload_required';
    end if;
    return private.write_choice_candidate(payload);
  end if;
  if not exists(select from public.projects where id=project and family_id=family and 'decisions'=any(modules)) then raise exception 'project_not_found'; end if;
  if operation='save_choice' and target is null then
    insert into public.project_lists(family_id,project_id,kind,name,columns,tags,sort_order)
      values(family,project,'candidates',btrim(item->>'question'),'[]','[]',
      (select coalesce(max(sort_order)+1,0) from public.project_lists where project_id=project)) returning id into lid;
    insert into public.project_decisions(family_id,project_id,question,status,options,final_choice,candidate_list_id,task_id)
      values(family,project,btrim(item->>'question'),'discussing','','',lid,task.id) returning id into target;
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

COMMIT;
