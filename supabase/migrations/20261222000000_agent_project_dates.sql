-- BOT-07 / PRJ-03 / PRJ-04: sparse, revision-checked project date confirmation.
-- Based on deployed definitions: retain candidate/list reads and the item SQL alias fix.
begin;

-- BOT-07 / PRJ-03 / PRJ-04: merge only sparse dates into the complete current resource.
-- Private and read-only: proposals validate exactly the command later sent to write_project.
create or replace function private.agent_project_date_command(family uuid, payload jsonb)
returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  parent_id uuid;
  target_id uuid;
  kind text := payload->>'targetType';
  resource jsonb;
  merged jsonb;
  dates jsonb := payload->'dates';
  end_field text;
  field text;
  value jsonb;
  parsed date;
begin
  if jsonb_typeof(payload) is distinct from 'object'
    or payload->>'action' is distinct from 'set_dates'
    or kind is null or kind not in ('project','milestone','task')
    or jsonb_typeof(payload->'projectId') is distinct from 'string'
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or payload->>'projectId' !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
    or payload->>'id' !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
    or (payload - array['action','projectId','targetType','id','dates']) <> '{}'::jsonb
    or jsonb_typeof(dates) is distinct from 'object' or dates = '{}'::jsonb then
    raise exception 'invalid_project';
  end if;
  parent_id := (payload->>'projectId')::uuid;
  target_id := (payload->>'id')::uuid;
  if not exists(select from public.projects p where p.family_id=family and p.id=parent_id) then
    raise exception 'project_not_found';
  end if;
  case kind
    when 'project' then
      if target_id <> parent_id then raise exception 'invalid_project'; end if;
      select to_jsonb(p) into resource from public.projects p where p.family_id=family and p.id=parent_id;
      end_field := 'target_on';
    when 'milestone' then
      select to_jsonb(m) into resource from public.project_milestones m
        where m.family_id=family and m.project_id=parent_id and m.id=target_id;
      end_field := 'ends_on';
    when 'task' then
      select to_jsonb(t) into resource from public.project_tasks t
        where t.family_id=family and t.project_id=parent_id and t.id=target_id;
      end_field := 'due_on';
  end case;
  if resource is null then raise exception 'project_not_found'; end if;
  for field,value in select * from jsonb_each(dates) loop
    if field <> 'starts_on' and field <> end_field then raise exception 'invalid_project'; end if;
    if value <> 'null'::jsonb then
      if jsonb_typeof(value) <> 'string' or dates->>field !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'invalid_project';
      end if;
      parsed := (dates->>field)::date;
      if to_char(parsed,'YYYY-MM-DD') <> dates->>field then raise exception 'invalid_project'; end if;
    end if;
  end loop;
  merged := resource || dates;
  if (merged->>end_field)::date < (merged->>'starts_on')::date then
    raise exception 'invalid_project';
  end if;
  if kind='milestone' then
    if merged->>'starts_on' is null and merged->>'ends_on' is not null then
      raise exception 'invalid_project';
    end if;
    merged := merged || jsonb_build_object('is_tentative',merged->>'starts_on' is null);
  end if;
  -- Server-derived only after validating and merging the trusted current row.
  -- The live writer requires this project contract; task edits must omit choiceId to retain links.
  return jsonb_build_object('action','save_' || kind,'projectId',parent_id,'id',target_id,'item',merged)
    || case when kind='project' then jsonb_build_object('choicesContract',true) else '{}'::jsonb end;
exception when data_exception then raise exception 'invalid_project';
end $$;
revoke all on function private.agent_project_date_command(uuid,jsonb) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.agent_project_read(family uuid, project_id_filter uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
    'project', jsonb_build_object('id',project.id,'title',project.title,'description',project.description,'status',project.status,'starts_on',project.starts_on,'target_on',project.target_on,'modules',project.modules,'sort_order',project.sort_order,'budget_limit',project.budget_limit,'revision',md5(to_jsonb(project)::text)),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.display_name) order by u.id)
      from public.memberships m join public.users u on u.id = m.user_id where m.family_id = family), '[]'),
    'areas', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'sort_order',a.sort_order) order by a.sort_order, a.id)
      from public.project_areas a where a.family_id = family and a.project_id = project.id), '[]'),
    'milestones', coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'area_id',m.area_id,
        'title',m.title,'starts_on',m.starts_on,'ends_on',m.ends_on,'is_tentative',m.is_tentative,
        'memo',m.memo,'event_id',m.event_id,'revision',md5(to_jsonb(m)::text)) order by m.starts_on,m.id)
      from public.project_milestones m where m.family_id=family and m.project_id=project.id), '[]'),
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
$function$
;

CREATE OR REPLACE FUNCTION private.agent_project_label(family uuid, payload jsonb, applied boolean, nominal boolean)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  action text := payload->>'action';
  item jsonb := payload->'item';
  project public.projects;
  task_title text;
  member_name text;
  item_label text;
  verb text;
  details text;
  label_date date;
  year_start date := date_trunc('year', now() at time zone 'Asia/Seoul')::date;
begin
  -- Validate date-command identifiers before the existing project lookup casts them.
  if action = 'set_dates' then
    item := private.agent_project_date_command(family, payload)->'item';
  end if;
  select * into project from public.projects p
    where p.family_id = family and p.id = (payload->>'projectId')::uuid;
  if not found then raise exception 'project_not_found'; end if;

  if action = 'set_dates' then
    item_label := item->>'title';
    verb := '날짜 변경';
    select string_agg(
      (case requested.key when 'starts_on' then '시작' when 'target_on' then '목표'
        when 'ends_on' then '종료' else '마감' end) || ' ' ||
      case when requested.value = 'null'::jsonb then '미정'
        else to_char((requested.value #>> '{}')::date, 'YYYY.MM.DD') end,
      ' · ' order by case requested.key when 'starts_on' then 0 else 1 end)
    into details from jsonb_each(payload->'dates') requested;
  elsif action = 'set_task_done' and payload->'done' = 'true'::jsonb then
    select t.title into task_title from public.project_tasks t
      where t.family_id = family and t.project_id = project.id and t.id = (payload->>'id')::uuid;
    if not found then raise exception 'project_not_found'; end if;
    item_label := task_title;
    verb := '완료';
  elsif action in ('save_task', 'save_expense') and payload->>'id' is null
      and jsonb_typeof(item->'title') = 'string' and char_length(btrim(item->>'title')) between 1 and 100 then
    item_label := btrim(item->>'title');
    if item->>'area_id' is not null and not exists (
      select from public.project_areas a where a.family_id = family and a.project_id = project.id
        and a.id = (item->>'area_id')::uuid
    ) then raise exception 'invalid_project'; end if;

    if action = 'save_task' then
      if coalesce(item->>'status', '') not in ('todo', 'in_progress', 'on_hold') then
        raise exception 'invalid_project';
      end if;
      if item->>'assignee_kind' = 'together' then member_name := '함께'; end if;
      label_date := (item->>'due_on')::date;
      verb := '할 일 추가';
    else
      if not ('budget' = any(project.modules)) then raise exception 'project_not_found'; end if;
      if (item->>'actual_amount' is null and item->>'estimated_amount' is null)
        or (item->>'actual_amount' is not null and (item->>'paid_on' is null or item->>'payer_id' is null)) then
        raise exception 'invalid_project';
      end if;
      label_date := (case when item->>'actual_amount' is not null
        then item->>'paid_on' else item->>'planned_on' end)::date;
      verb := '지출 기록';
    end if;

    if coalesce(item->>'assignee_id', item->>'payer_id') is not null then
      select u.display_name into member_name from public.memberships m join public.users u on u.id = m.user_id
        where m.family_id = family and u.id = coalesce(item->>'assignee_id', item->>'payer_id')::uuid;
      if not found then raise exception 'invalid_project'; end if;
    end if;

    details := concat_ws(' · ',
      case when label_date is not null then
        (case when action = 'save_task' then '마감 ' else '' end)
        || to_char(label_date, case when date_trunc('year', label_date::timestamp)::date = year_start
          then 'MM.DD' else 'YYYY.MM.DD' end)
      end,
      member_name,
      case when action = 'save_expense' and applied then
        (case when item->>'actual_amount' is null then '예상 ' else '' end)
        || to_char(coalesce(item->>'actual_amount', item->>'estimated_amount')::numeric, 'FM9,999,999,999,999,990')
        || '원'
      end);
  else
    raise exception 'invalid_project';
  end if;

  return format('‘%s’ · ‘%s’%s %s%s', project.title, item_label,
    case when nullif(details, '') is not null then ' (' || details || ')' else '' end, verb,
    case when applied then '했어요.' when nominal then '' else '할까요?' end);
end;
$function$
;

CREATE OR REPLACE FUNCTION private.execute_agent_actions_with_unbatched_inventory(family uuid, actor uuid, scope text, actions jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  category_request jsonb; a jsonb; p jsonb; e jsonb; entry jsonb; current_row jsonb; target uuid; stock
    public.inventory_items;
  category uuid; saved uuid; one_result jsonb; results jsonb:='[]';
  old_sub text:=current_setting('request.jwt.claim.sub',true);
begin
  if actor is null or not exists(select 1 from public.memberships m where m.user_id=actor and m.family_id=family) then
    raise exception 'forbidden';
  end if;
  if scope not in ('shared','private') or jsonb_typeof(actions)<>'array' or jsonb_array_length(actions) not between
    1 and 20 then
    raise exception 'invalid_chat';
  end if;
  -- Project calendar links and withdrawal take the family lock before event or inventory locks.
  if exists (select from jsonb_array_elements(actions) item where item->>'domain' = 'project') then
    perform pg_advisory_xact_lock(hashtextextended(family::text, 8));
  end if;
  perform pg_advisory_xact_lock(hashtextextended(family::text,3));
  perform pg_advisory_xact_lock(hashtextextended(family::text,6));
  -- Check every snapshot before executing the batch (check + restock may target the same row).
  for a in select value from jsonb_array_elements(actions) loop
    p:=a->'payload';
    if a->>'domain' = 'project' and p->>'action' = 'set_dates' then
      perform private.agent_project_date_command(family, p);
    end if;
    target:=nullif(p->>'id','')::uuid;
    if a->>'domain'='event' then
      if p->'event'->>'visibility'='private' and scope<>'private' then
        raise exception 'private_chat_required';
      end if;
      if target is not null then
        select to_jsonb(ev) into current_row from public.events ev where ev.id=target and ev.family_id=family for
          update;
        if current_row is null then
          raise exception 'event_not_found';
        end if;
        if current_row->>'visibility'='private' and (scope<>'private' or current_row->>'owner_id' is distinct from
          actor::text) then
          raise exception 'event_forbidden';
        end if;
        if a->'expected'->>target::text is distinct from private.agent_event_revision(target) then
          raise exception 'state_conflict';
        end if;
      end if;
    elsif a->>'domain'='inventory' then
      if p->>'action' not in ('save','adjust','delete','used-up','status') then
        raise exception 'invalid_inventory';
      end if;
      if target is null and p->>'action'<>'save' then
        raise exception 'invalid_inventory';
      end if;
      if target is not null then
        select to_jsonb(i) into current_row from public.inventory_items i where i.id=target and i.family_id=family
          for update;
        if current_row is null or a->'expected'->>target::text is distinct from md5(current_row::text) then
          raise exception 'state_conflict';
        end if;
      end if;
    elsif a->>'domain'='cart' then
      if p->>'action' not in ('add','save','delete','check','restock') then
        raise exception 'invalid_cart';
      end if;
      if p->>'action' in ('check','save','delete') then
        select to_jsonb(c) into current_row from public.cart_items c where c.id=target and c.family_id=family and
          c.purchased_at is null for update;
        if current_row is null or a->'expected'->>target::text is distinct from md5(current_row::text) then
          raise exception 'state_conflict';
        end if;
      elsif p->>'action'='restock' then
        if jsonb_typeof(p->'entries')<>'array' or jsonb_array_length(p->'entries') not between 1 and 100 then
          raise exception 'invalid_cart';
        end if;
        for entry in select value from jsonb_array_elements(p->'entries') loop
          select to_jsonb(c) into current_row from public.cart_items c where c.id=(entry->>'id')::uuid and
            c.family_id=family and c.purchased_at is null for update;
          if current_row is null or a->'expected'->>(entry->>'id') is distinct from md5(current_row::text) then
            raise exception 'state_conflict';
          end if;
          select * into stock from public.inventory_items i where i.family_id=family and
            (i.id=nullif(current_row->>'inventory_item_id','')::uuid or (current_row->>'inventory_item_id' is null
              and private.normalize_cart_name(i.name)=private.normalize_cart_name(current_row->>'name'))) order by
              i.id limit 1 for update;
          if found and a->'expected'->>stock.id::text is distinct from md5(to_jsonb(stock)::text) then
            raise exception 'state_conflict';
          end if;
        end loop;
      end if;
    elsif a->>'domain' = 'project' then
      perform private.agent_project_label(family, p, false, false);
      if p->>'action' = 'set_dates' then
        case p->>'targetType'
          when 'project' then
            select to_jsonb(pr) into current_row from public.projects pr
              where pr.id = target and pr.id = (p->>'projectId')::uuid and pr.family_id = family
              for update;
          when 'milestone' then
            select to_jsonb(m) into current_row from public.project_milestones m
              where m.id = target and m.project_id = (p->>'projectId')::uuid and m.family_id = family
              for update;
          when 'task' then
            select to_jsonb(t) into current_row from public.project_tasks t
              where t.id = target and t.project_id = (p->>'projectId')::uuid and t.family_id = family
              for update;
        end case;
        if current_row is null or a->'expected'->>target::text is distinct from md5(current_row::text) then
          raise exception 'state_conflict';
        end if;
      elsif p->>'action' = 'set_task_done' then
        select to_jsonb(t) into current_row from public.project_tasks t
          where t.id = target and t.project_id = (p->>'projectId')::uuid and t.family_id = family
          for update;
        if current_row is null or a->'expected'->>target::text is distinct from md5(current_row::text) then
          raise exception 'state_conflict';
        end if;
      end if;
    else raise exception 'invalid_chat'; end if;
  end loop;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  for a in select value from jsonb_array_elements(actions) loop
    p:=a->'payload'; target:=nullif(p->>'id','')::uuid;
    if a->>'domain' = 'project' then
      a := jsonb_set(a, '{label}', to_jsonb(private.agent_project_label(family, p, true, false)));
      -- Pass only the allowed action fields to the existing user-authorized write RPCs.
      if p->>'action' = 'set_dates' then
        p := private.agent_project_date_command(family, p);
      else
        p := jsonb_build_object('action', p->'action', 'projectId', p->'projectId', 'item', p->'item',
          'id', case when p->>'action' = 'set_task_done' then p->'id' end,
          'done', case when p->>'action' = 'set_task_done' then true end);
      end if;
      if p->>'action' = 'save_expense' then
        saved := public.write_project_budget(p);
      else
        saved := public.write_project(p);
      end if;
      -- The ordinary form writer trims titles. Preserve legacy whitespace for date-only edits,
      -- using only the trusted, locked-row snapshot produced by the private helper.
      if a->'payload'->>'action' = 'set_dates'
          and p->'item'->>'title' is distinct from btrim(p->'item'->>'title') then
        case p->>'action'
          when 'save_project' then
            update public.projects pr set title = p->'item'->>'title'
              where pr.id = saved and pr.id = (p->>'projectId')::uuid and pr.family_id = family;
          when 'save_milestone' then
            update public.project_milestones m set title = p->'item'->>'title'
              where m.id = saved and m.project_id = (p->>'projectId')::uuid and m.family_id = family;
          when 'save_task' then
            update public.project_tasks t set title = p->'item'->>'title'
              where t.id = saved and t.project_id = (p->>'projectId')::uuid and t.family_id = family;
        end case;
      end if;
      results := results || jsonb_build_array(jsonb_build_object(
        'domain', 'project', 'label', a->'label', 'result', jsonb_build_object('id', saved)
      ));
      continue;
    end if;
    a:=jsonb_set(a,'{label}',to_jsonb(private.agent_action_label(family,a,true)));
    if a->>'domain'='event' then
      e:=p->'event';
      if p->>'action'='delete' then
        perform public.delete_event(target,(p->>'occurrenceDate')::date,p->>'scope');
        one_result:=jsonb_build_object('id',target);
      else
      saved:=public.save_event(target,e->>'title',e->>'place',e->>'memo',(e->>'categoryId')::uuid,e->>'visibility',
        (e->>'startDate')::date,(e->>'endDate')::date,(e->>'startTime')::time,(e->>'endTime')::time,
          (e->>'isAllDay')::boolean,
        coalesce(e->>'kind','event'),coalesce(e->>'ddayStyle','normal'),coalesce(e->>'celebrateMessage',''),
        case when e ? 'remindBefore' then (e->>'remindBefore')::integer else 30 end,e->>'recurrence',
          (p->>'occurrenceDate')::date,e->>'scope');
      one_result:=jsonb_build_object('id',saved);
      end if;
    elsif a->>'domain'='inventory' then
      saved:=public.write_inventory(p); one_result:=jsonb_build_object('id',saved);
    else
      if p->>'action'='restock' then
        -- Explicit purchase completion includes checking the selected rows in the same transaction.
        for entry in select value from jsonb_array_elements(p->'entries') loop
          perform public.write_cart(jsonb_build_object('action','check','id',entry->>'id','checked',true));
        end loop;
      end if;
      if p->>'action' in ('add', 'save') then
        select c.id into category from public.inventory_categories c
          where c.family_id = family and c.id::text = lower(p->'item'->>'category_id');
        if category is null and p->>'action' = 'save' then
          select c.category_id into category from public.cart_items c
            where c.family_id = family and c.id = target;
        end if;
        if category is null then
          category_request := public.cart_category_command('prepare', jsonb_build_object(
            'name', p->'item'->>'name', 'skipUncategorized', true
          ));
          one_result := private.write_cart_with_category(family, actor, jsonb_build_object(
            'id', category_request->'id', 'categoryId', category_request->'categoryId', 'command', p
          ));
        else
          p := jsonb_set(p, '{item,category_id}', to_jsonb(category));
          one_result := public.write_cart(p);
        end if;
      else
        one_result := public.write_cart(p);
      end if;
      if one_result ? 'duplicate' then
        raise exception 'cart_duplicate';
      end if;
    end if;
    results:=results||jsonb_build_array(jsonb_build_object('domain',a->>'domain','label',a->>'label','result',
      one_result));
  end loop;
  perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  return results;
exception when others then
  perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true); raise;
end $function$
;

revoke all on function private.agent_project_read(uuid,uuid),
  private.agent_project_label(uuid,jsonb,boolean,boolean),
  private.execute_agent_actions_with_unbatched_inventory(uuid,uuid,text,jsonb)
  from public, anon, authenticated;

commit;
