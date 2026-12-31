-- CAL-14. The month and day are part of the recurrence rule, including a
-- requested day 30 that fell on day 29 in the first year. No event is rewritten.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- Refuse to remove support while a family still uses a lunar rule.
do $$
begin
  if exists (select from public.events where recurrence like 'lunar_yearly:%') then
    raise exception 'Lunar events exist. Keep the compatible app and database.';
  end if;
end;
$$;

alter table public.events drop constraint events_recurrence_check;
alter table public.events add constraint events_recurrence_check
  check (recurrence in ('daily','weekly','monthly','yearly'));

-- Keep the deployed save_event implementation, grants, confirmation and
-- notification paths intact. Abort on an unknown function body.
do $migration$
declare
  fragment record;
  definition text;
begin
  for fragment in select * from (values
    ('public.save_event(uuid,text,text,text,uuid,text,date,date,time,time,boolean,text,text,text,integer,text,date,text)'::regprocedure,
     $old$event_recurrence not in ('daily','weekly','monthly','yearly')$old$,
     $new$(event_recurrence not in ('daily','weekly','monthly','yearly')
      and not (event_recurrence ~ '^lunar_yearly:(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|30)$'
        and ((event_id is not null and occurrence_date is not null and edit_scope is not distinct from 'single')
          or private.is_lunar_occurrence(event_recurrence, event_start_date) is true)))$new$),
    ('mcp_oauth_private.change_event(text,uuid,jsonb,uuid,boolean)'::regprocedure,
     $old$target.recurrence not in ('daily','weekly','monthly','yearly')$old$,
     $new$(target.recurrence not in ('daily','weekly','monthly','yearly') and target.recurrence !~ '^lunar_yearly:(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|30)$')$new$),
    ('mcp_oauth_private.change_event(text,uuid,jsonb,uuid,boolean)'::regprocedure,
     $old$if target.start_date < date '0001-01-01'$old$,
     $new$if (target.recurrence like 'lunar_yearly:%' and edit_scope is distinct from 'single'
      and private.is_lunar_occurrence(target.recurrence, target.start_date) is not true)
    or target.start_date < date '0001-01-01'$new$)
  ) as patches(target, old_text, new_text) loop
    definition := pg_get_functiondef(fragment.target);
    if cardinality(string_to_array(definition, fragment.new_text)) <> 2 then
      raise exception 'Unexpected definition for %', fragment.target;
    end if;
    execute replace(definition, fragment.new_text, fragment.old_text);
  end loop;
end;
$migration$;

create or replace function private.is_event_occurrence(target public.events, occurrence date)
returns boolean language sql immutable set search_path = '' as $$
  select occurrence >= target.start_date and
    (target.recurrence_until is null or occurrence <= target.recurrence_until) and
    case target.recurrence
      when 'daily' then true
      when 'weekly' then (occurrence - target.start_date) % 7 = 0
      when 'monthly' then extract(day from occurrence) = extract(day from target.start_date)
      when 'yearly' then to_char(occurrence, 'MM-DD') = to_char(target.start_date, 'MM-DD')
      else false end;
$$;
drop function private.is_lunar_occurrence(text, date);
commit;
