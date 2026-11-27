-- Avoid a PL/pgSQL name collision when checking for project actions.
create or replace function private.execute_agent_actions_with_unbatched_inventory(
  family uuid, actor uuid, scope text, actions jsonb)
  returns jsonb
language plpgsql security definer set search_path='' as $$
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
    p:=a->'payload'; target:=nullif(p->>'id','')::uuid;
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
      if p->>'action' = 'set_task_done' then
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
      p := jsonb_build_object('action', p->'action', 'projectId', p->'projectId', 'item', p->'item',
        'id', case when p->>'action' = 'set_task_done' then p->'id' end,
        'done', case when p->>'action' = 'set_task_done' then true end);
      if p->>'action' = 'save_expense' then
        saved := public.write_project_budget(p);
      else
        saved := public.write_project(p);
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
end $$;
revoke all on function private.execute_agent_actions_with_unbatched_inventory(uuid,uuid,text,jsonb)
  from public, anon, authenticated;
