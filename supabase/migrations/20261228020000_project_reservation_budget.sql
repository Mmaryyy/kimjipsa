BEGIN;

-- PRJ-08/10. An expense is linked only after its match has been confirmed.
-- The approved preview contained no duplicate expenses, so no matches are written here.
alter table public.project_reservations add unique(id,project_id,family_id);
alter table public.project_expenses add column reservation_id uuid,
  add unique(reservation_id),
  add foreign key(reservation_id,project_id,family_id)
    references public.project_reservations(id,project_id,family_id) on delete set null (reservation_id);

create function private.protect_project_reservation_amounts()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then
    if pg_trigger_depth()=1 and exists(select from public.projects where id=old.project_id and family_id=old.family_id)
      and (old.paid_amount>0 or exists(select from public.project_expenses where reservation_id=old.id)) then
      raise exception 'project_reservation_has_payment';
    end if;
    return old;
  end if;
  if (new.total_amount<>trunc(new.total_amount) and (tg_op='INSERT' or new.total_amount is distinct from old.total_amount))
    or (new.paid_amount<>trunc(new.paid_amount) and (tg_op='INSERT' or new.paid_amount is distinct from old.paid_amount)) then
    raise exception 'project_reservation_whole_won';
  end if;
  return new;
end $$;
create trigger protect_project_reservation_amounts before insert or update of total_amount,paid_amount or delete
on public.project_reservations for each row execute function private.protect_project_reservation_amounts();

create function private.protect_linked_project_expense()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.reservation_id is not null and pg_trigger_depth()=1
    and exists(select from public.projects where id=old.project_id and family_id=old.family_id) then
    if tg_op='DELETE' then raise exception 'project_reservation_has_payment'; end if;
    if (to_jsonb(new)-'reservation_id') is distinct from (to_jsonb(old)-'reservation_id') then
      raise exception 'project_reservation_has_payment';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger protect_linked_project_expense before update or delete on public.project_expenses
for each row execute function private.protect_linked_project_expense();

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
    'decisions', coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'task_id',d.task_id,'question',d.question,'status',d.status,'due_on',d.due_on,'options',d.options,'candidates',case when d.status='discussing' then coalesce((select jsonb_agg(i.title order by i.sort_order,i.id) from public.project_list_items i where i.list_id=d.candidate_list_id),'[]'::jsonb) else '[]'::jsonb end,'final_choice',coalesce((select i.title from public.project_list_items i where i.id=d.selected_candidate_id),nullif(d.final_choice,'')))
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
        select jsonb_agg(jsonb_build_object('title',i.title,'links',i.links,'values',coalesce((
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
    'expenses', coalesce((
      select jsonb_agg(to_jsonb(entry) order by coalesce(entry.paid_on,entry.planned_on),entry.id)
      from (
        select e.id,e.area_id,e.title,e.estimated_amount,e.planned_on,e.actual_amount,e.paid_on,e.payer_id,e.memo,e.links,
          null::uuid as reservation_id,case when e.actual_amount is null then e.estimated_amount else 0 end as remaining_amount,
          null::text as reservation_status
        from public.project_expenses e where e.family_id=family and e.project_id=project.id and e.reservation_id is null
        union all
        select r.id,r.area_id,r.title,
          case when r.status<>'cancelled' and r.total_amount=trunc(r.total_amount) then r.total_amount end,
          r.payment_deadline,
          case when r.paid_amount=trunc(r.paid_amount) then r.paid_amount end,
          case when e.actual_amount=r.paid_amount then e.paid_on end,
          case when e.actual_amount=r.paid_amount then e.payer_id end,
          case when 'reservations'=any(project.modules) then r.memo else '' end,
          case when 'reservations'=any(project.modules) then r.links else '{}'::text[] end,r.id,
          case when r.status in ('planned','booked') and r.total_amount=trunc(r.total_amount)
            and coalesce(r.paid_amount,0)=trunc(coalesce(r.paid_amount,0))
            then r.total_amount-coalesce(r.paid_amount,0) end,r.status as reservation_status
        from public.project_reservations r
        left join public.project_expenses e on (e.reservation_id,e.project_id,e.family_id)=(r.id,r.project_id,r.family_id)
        where r.family_id=family and r.project_id=project.id
      ) entry
      where 'budget'=any(project.modules)
    ),'[]'::jsonb)
  );
end;
$$;

COMMIT;
