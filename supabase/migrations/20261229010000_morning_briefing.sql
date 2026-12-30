BEGIN;

create function private.morning_briefing_data() returns jsonb
language sql stable set search_path = '' as $$
  with days as (
    select distinct m.family_id, u.id as user_id, day.date
    from public.users u join public.memberships m on m.user_id = u.id
    cross join lateral (values
      (((now() - interval '5 minutes') at time zone 'Asia/Seoul')::date),
      (((now() + interval '3 minutes') at time zone 'Asia/Seoul')::date)
    ) day(date)
    where ((day.date + u.morning_summary_time) at time zone 'Asia/Seoul') - now()
      between interval '-5 minutes' and interval '3 minutes'
  ), families as (select distinct family_id from days),
  family_days as (select distinct family_id, date from days),
  items as (
    select t.id, d.family_id, 'todo' as area, t.title, d.date,
      case when t.visibility = 'private' then t.owner_id end as owner_id, null::boolean as low_stock, null::uuid as recipient_id
    from family_days d join public.todos t on t.family_id = d.family_id
    where t.completed_at is null and (t.due_on is null or t.due_on <= d.date)
    union all
    select p.id, d.family_id, 'due', p.title, d.date, null, null, d.user_id
    from days d cross join lateral private.project_deadlines(d.family_id, d.date, d.date) p
    where private.project_deadline_recipient(p.kind, p."assigneeKind", p."assigneeId", d.user_id)
    union all
    select c.id, f.family_id, 'cart', c.name, null, null, null, null
    from families f join public.cart_items c on c.family_id = f.family_id
    where c.purchased_at is null
    union all
    select i.id, f.family_id, 'stock', i.name, null, null,
      case when i.mode = 'status' then i.status = 'low' else i.quantity > 0 end, null
    from families f join public.inventory_items i on i.family_id = f.family_id
    where (i.mode = 'status' and i.status in ('low', 'none'))
      or (i.mode = 'quantity' and (i.quantity = 0 or i.quantity <= i.min_quantity))
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', id, 'familyId', family_id, 'area', area, 'title', title, 'date', date, 'ownerId', owner_id, 'lowStock', low_stock, 'recipientId', recipient_id
  )) order by id, area, date, recipient_id), '[]') from items;
$$;
revoke all on function private.morning_briefing_data() from public, anon, authenticated;

create function private.morning_briefing_shared(family uuid, refs jsonb) returns boolean
language sql stable set search_path = '' as $$
  select not exists (
    select from jsonb_array_elements_text(refs->'eventIds') e(id)
    where not exists(select from public.events ev where ev.id = e.id::uuid
      and ev.family_id = family and ev.visibility = 'shared')
  ) and not exists (
    select from jsonb_array_elements_text(refs->'todoIds') t(id)
    where not exists(select from public.todos task where task.id = t.id::uuid
      and task.family_id = family and task.visibility = 'shared')
  ) and not exists (
    select from jsonb_array_elements(refs->'occurrences') as occurrence
    where not private.notification_occurrence_valid((occurrence->>'eventId')::uuid, occurrence->>'originalDate')
  );
$$;
revoke all on function private.morning_briefing_shared(uuid,jsonb) from public, anon, authenticated;

create function private.morning_briefing_redacted(payload jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select (payload - 'eventIds' - 'todoIds' - 'occurrences' - 'personalEventIds' - 'personalTodoIds' - 'personalOccurrences' - 'personal')
    || jsonb_build_object('briefing', jsonb_build_object(
      'push', '오늘의 브리핑을 앱에서 확인해 주세요.',
      'opening', '오늘의 브리핑을 앱에서 확인해 주세요.', 'paragraphs', '[]'::jsonb, 'source', 'rules'));
$$;
revoke all on function private.morning_briefing_redacted(jsonb) from public, anon, authenticated;

create function private.redact_morning_briefings() returns trigger
language plpgsql security definer set search_path = '' as $$
declare shared_key text := case tg_table_name when 'events' then 'eventIds' else 'todoIds' end;
  personal_key text := case tg_table_name when 'events' then 'personalEventIds' else 'personalTodoIds' end;
  occurrence jsonb;
begin
  if tg_table_name = 'event_exceptions' then
    if not new.cancelled then return null; end if;
    occurrence := jsonb_build_array(jsonb_build_object('eventId', new.event_id, 'originalDate', new.original_date));
    update public.notifications n set payload = private.morning_briefing_redacted(n.payload)
      where n.family_id = new.family_id and n.kind = 'morning_summary' and n.payload ? 'briefing'
        and (n.payload->'occurrences' @> occurrence or n.payload->'personalOccurrences' @> occurrence);
    update pgmq.q_family_agent_jobs q set message = q.message - 'model' - 'result' - 'eventIds' - 'todoIds' - 'occurrences'
      where q.message->>'kind' = 'morning_briefing_v1' and q.message->'occurrences' @> occurrence;
    return null;
  end if;
  if tg_op = 'UPDATE' and old.visibility = new.visibility and old.owner_id is not distinct from new.owner_id then
    if tg_table_name <> 'events' then return null; end if;
    if new.recurrence_until is null or
      (old.recurrence_until is not null and new.recurrence_until >= old.recurrence_until) then return null; end if;
  end if;
  update public.notifications n set payload = private.morning_briefing_redacted(n.payload)
    where n.family_id = old.family_id and n.kind = 'morning_summary' and n.payload ? 'briefing'
      and (n.payload->shared_key ? old.id::text or n.payload->personal_key ? old.id::text);
  update pgmq.q_family_agent_jobs q set message = q.message - 'model' - 'result' - 'eventIds' - 'todoIds'
    where q.message->>'kind' = 'morning_briefing_v1' and q.message->shared_key ? old.id::text;
  return null;
end;
$$;
revoke all on function private.redact_morning_briefings() from public, anon, authenticated;
create trigger morning_briefing_event_visibility after update of visibility, owner_id, recurrence_until or delete on public.events
  for each row execute function private.redact_morning_briefings();
create trigger morning_briefing_occurrence_cancelled after insert or update of cancelled on public.event_exceptions
  for each row execute function private.redact_morning_briefings();
create trigger morning_briefing_todo_visibility after update of visibility, owner_id or delete on public.todos
  for each row execute function private.redact_morning_briefings();

create function private.validate_morning_briefing(model jsonb, draft jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare field text; rendered text; result jsonb := '{}'; budget int; shared_count int;
  available int; known_numbers text[]; cited jsonb;
begin
  if jsonb_typeof(draft) is distinct from 'object'
    or draft - 'push' - 'opening' - 'pushFacts' - 'openingFacts' <> '{}'::jsonb then return null; end if;
  select sum((value->>'count')::int) into shared_count from jsonb_array_elements(model->'sample');
  if shared_count is null or (model->>'limit')::int is distinct from
    (case when shared_count = 0 then 38 when shared_count <= 5 then 54 else 48 end) then return null; end if;
  with areas as (select value from jsonb_array_elements(model->'sample')),
    facts as (select item from areas cross join lateral jsonb_array_elements(value->'items') item),
    times as (select time::int as minute from facts cross join lateral
      (values (item->>'start'), (item->>'end')) t(time) where time is not null)
  select (select count(*) from facts), array(
    select shared_count::text
    union select value->>'count' from areas
    union select regexp_replace(m[1], '^0+(?=[0-9])', '') from facts
      cross join lateral regexp_matches(normalize(item->>'title', NFKC), '[0-9]+', 'g') m
    union select (minute / 60)::text from times
    union select (case when minute / 60 % 12 = 0 then 12 else minute / 60 % 12 end)::text from times
    union select (minute % 60)::text from times
  ) into available, known_numbers;
  foreach field in array array['push', 'opening'] loop
    cited := draft->(field || 'Facts');
    if jsonb_typeof(draft->field) is distinct from 'string'
      or jsonb_typeof(cited) is distinct from 'array'
      or jsonb_typeof(model->'required'->field) is distinct from 'array'
      or not cited @> (model->'required'->field) then return null; end if;
    if exists(select from jsonb_array_elements(cited) v
      where jsonb_typeof(v) <> 'number' or v not in (select to_jsonb(n) from generate_series(1, available) n))
      then return null; end if;
    rendered := normalize(draft->>field, NFKC);
    budget := case when field = 'push' then (model->>'limit')::int else 600 end;
    if char_length(rendered) not between 1 and budget or btrim(rendered) = ''
      or rendered ~* '[a-z][a-z0-9+.-]*://|www[.]|[a-z0-9-]+[.](com|net|org|kr|io)\M|\]\(|(mailto|tel|data|javascript):|[[:cntrl:]<>]|(개인|비공개)[[:space:]]*(일정|할[[:space:]]*일)'
      or exists(select from regexp_matches(rendered, '[0-9]+', 'g') m
        where not regexp_replace(m[1], '^0+(?=[0-9])', '') = any(known_numbers))
      then return null; end if;
    result := result || jsonb_build_object(field, rendered);
  end loop;
  return result;
end;
$$;
revoke all on function private.validate_morning_briefing(jsonb,jsonb) from public, anon, authenticated;

create function private.morning_briefing_project_deadlines(family uuid, recipient uuid, due_date date, covered jsonb default null)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', group_id, 'title', group_title, 'items', items)
    order by group_title, group_id), '[]'::jsonb)
  from (
    select d."projectId" as group_id, d."projectTitle" as group_title,
      jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title)
        order by d.kind, d.title, d.id) as items
    from private.project_deadlines(family, due_date, due_date) d
    where (d.kind = 'task' and d."assigneeKind" = 'unassigned'
      or private.project_deadline_recipient(d.kind, d."assigneeKind", d."assigneeId", recipient))
      and (covered is null or exists(
        select from jsonb_array_elements(covered) project
        cross join lateral jsonb_array_elements(project->'items') item
        where project->>'id' = d."projectId"::text and item->>'id' = d.id::text and item->>'kind' = d.kind))
      and not exists(select from private.notification_schedule_log l
        where l.dedupe_key = 'project:' || recipient || ':' || d.kind || ':' || d.id || ':' || due_date)
      and (d.kind <> 'task' or not exists(
        select from public.project_decisions decision join private.notification_schedule_log l
          on l.dedupe_key = 'project:' || recipient || ':decision:' || decision.id || ':' || due_date
        where decision.family_id = family and decision.task_id = d.id))
    group by d."projectId", d."projectTitle"
  ) groups;
$$;
revoke all on function private.morning_briefing_project_deadlines(uuid, uuid, date, jsonb) from public, anon, authenticated;

create function private.morning_briefing_tick(operation text, input jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  candidate jsonb;
  target_user uuid;
  target_family uuid;
  day date;
  due timestamptz;
  tick timestamptz := now();
  key text;
  payload jsonb;
  job record;
  worker_id uuid;
  notification_id uuid;
  processed int := 0;
begin
  if operation = 'briefing_prepare' then
    update pgmq.q_family_agent_jobs q set message = q.message - 'model' - 'result' - 'eventIds' - 'todoIds'
      where q.message->>'kind' = 'morning_briefing_v1' and q.message ? 'model'
        and (q.message->>'due')::timestamptz <= tick - interval '5 minutes';
    delete from pgmq.q_family_agent_jobs q where q.message->>'kind' = 'morning_briefing_v1'
      and (q.message->>'expires')::timestamptz <= tick;
  end if;
  for candidate in select value from jsonb_array_elements(input) order by value->>'userId', value->>'date' loop
    target_user := (candidate->>'userId')::uuid;
    target_family := (candidate->>'familyId')::uuid;
    day := (candidate->>'date')::date;
    select (day + u.morning_summary_time) at time zone 'Asia/Seoul' into due
      from public.users u join public.memberships m on m.user_id = u.id
      where u.id = target_user and m.family_id = target_family;
    if not found or due is distinct from (candidate->>'due')::timestamptz then continue; end if;
    key := 'morning:' || target_user || ':' || day;
    -- Same key and lock as the old scheduler, including overlapping deploys.
    perform pg_advisory_xact_lock(hashtextextended(key, 5));
    if exists(select 1 from private.notification_schedule_log l where l.dedupe_key = key)
      then continue; end if;
    select q.msg_id, q.message into job from pgmq.q_family_agent_jobs q
      where q.message->>'kind' = 'morning_briefing_v1' and q.message->>'key' = key;
    if operation = 'briefing_prepare' then
      if found or due <= tick or due > tick + interval '3 minutes' then continue; end if;
      select w.id into worker_id from public.agent_workers w
        where w.family_id = target_family and w.enabled and w.last_seen_at > tick - interval '2 minutes'
        order by w.id limit 1;
      if not found then continue; end if;
      perform pgmq.send('family_agent_jobs', jsonb_build_object(
        'kind', 'morning_briefing_v1', 'key', key, 'userId', target_user, 'familyId', target_family,
        'due', due, 'expires', ((day + 1)::timestamp at time zone 'Asia/Seoul') + interval '5 minutes',
        'model', candidate->'model', 'eventIds', candidate->'eventIds', 'todoIds', candidate->'todoIds', 'occurrences', candidate->'occurrences'
      ));
      -- Only the gateway receives the wake-up. The chat feed has no briefing event.
      perform realtime.send('{}', 'briefing.ready', 'worker:' || worker_id || ':jobs', true);
    elsif operation = 'briefing_publish' then
      if due > tick or due <= tick - interval '5 minutes' then continue; end if;
      -- Lock references before writing so a concurrent visibility trigger cannot miss a new row.
      perform from public.events e where candidate->'eventIds' ? e.id::text
        or candidate->'personalEventIds' ? e.id::text order by e.id for share;
      perform from public.todos t where candidate->'todoIds' ? t.id::text
        or candidate->'personalTodoIds' ? t.id::text order by t.id for share;
      payload := candidate->'briefing' || jsonb_build_object('source', 'rules');
      if job.message->'model' = candidate->'model' and (job.message->>'due')::timestamptz = due
        and job.message->>'familyId' = target_family::text and job.message ? 'result' then
        payload := payload || (job.message->'result') || jsonb_build_object('source', 'ai');
      end if;
      payload := jsonb_strip_nulls(jsonb_build_object(
        'date', day, 'briefing', payload, 'eventIds', candidate->'eventIds',
        'todoIds', candidate->'todoIds', 'occurrences', candidate->'occurrences', 'personal', candidate->'personal',
        'personalEventIds', candidate->'personalEventIds', 'personalTodoIds', candidate->'personalTodoIds',
        'personalOccurrences', candidate->'personalOccurrences'
      ));
      if not private.morning_briefing_shared(target_family, candidate)
        or exists(select from jsonb_array_elements(candidate->'personalOccurrences') occurrence
          where not private.notification_occurrence_valid((occurrence->>'eventId')::uuid, occurrence->>'originalDate'))
        or exists(select from jsonb_array_elements_text(candidate->'personalEventIds') r(id)
          where not exists(select from public.events e where e.id = r.id::uuid
            and e.family_id = target_family and e.owner_id = target_user and e.visibility = 'private'))
        or exists(select from jsonb_array_elements_text(candidate->'personalTodoIds') r(id)
          where not exists(select from public.todos t where t.id = r.id::uuid
            and t.family_id = target_family and t.owner_id = target_user and t.visibility = 'private'))
      then payload := private.morning_briefing_redacted(payload); end if;
      payload := payload || jsonb_build_object('projectDeadlines',
        private.morning_briefing_project_deadlines(target_family, target_user, day + 1));
      insert into public.notifications(user_id, family_id, kind, payload)
      values (target_user, target_family, 'morning_summary', payload) returning id into notification_id;
      insert into private.notification_schedule_log(dedupe_key, notification_id) values (key, notification_id);
      if job.msg_id is not null then
        update pgmq.q_family_agent_jobs q set message = q.message - 'model' - 'result' - 'eventIds' - 'todoIds'
          where q.msg_id = job.msg_id;
      end if;
    else raise exception 'invalid_operation'; end if;
    processed := processed + 1;
  end loop;
  return to_jsonb(processed);
end;
$$;
revoke all on function private.morning_briefing_tick(text,jsonb) from public, anon, authenticated;

create function public.morning_briefing_command(operation text, input jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  worker public.agent_workers;
  job record;
  result jsonb;
  lease uuid;
begin
  select * into worker from public.agent_workers w where w.id = auth.uid() and w.enabled;
  if not found then raise exception 'forbidden'; end if;
  if operation = 'claim' then
    select q.msg_id, q.message into job from pgmq.q_family_agent_jobs q
      where q.message->>'kind' = 'morning_briefing_v1' and q.message->>'familyId' = worker.family_id::text
        and (q.message->>'due')::timestamptz > clock_timestamp() + interval '5 seconds'
        and (input->>'id' is null or q.msg_id = (input->>'id')::bigint)
        and not q.message ? 'lease' and q.message ? 'model'
        and private.morning_briefing_shared(worker.family_id, q.message)
        and exists(select 1 from public.memberships m where m.family_id = worker.family_id
          and m.user_id::text = q.message->>'userId')
      order by (q.message->>'due')::timestamptz, q.msg_id
      limit 1 for update skip locked;
    if not found then return 'null'; end if;
    lease := gen_random_uuid();
    update pgmq.q_family_agent_jobs q set message = q.message ||
      jsonb_build_object('lease', lease, 'workerId', worker.id) where q.msg_id = job.msg_id;
    return jsonb_build_object('id', job.msg_id::text, 'lease', lease,
      'due', job.message->'due', 'model', job.message->'model');
  elsif operation = 'complete' then
    select q.msg_id, q.message into job from pgmq.q_family_agent_jobs q where q.msg_id = (input->>'id')::bigint
      and q.message->>'kind' = 'morning_briefing_v1' and q.message->>'familyId' = worker.family_id::text
      and q.message->>'workerId' = worker.id::text and q.message->>'lease' = input->>'lease'
      and not q.message ? 'result'
      and exists(select 1 from public.memberships m where m.family_id = worker.family_id
        and m.user_id::text = q.message->>'userId')
      for update;
    if not found or (job.message->>'due')::timestamptz <= clock_timestamp() then return 'null'; end if;
    if not private.morning_briefing_shared(worker.family_id, job.message) or not job.message ? 'model'
      then return 'null'; end if;
    result := private.validate_morning_briefing(job.message->'model', input->'result');
    if result is null then return 'null'; end if;
    update pgmq.q_family_agent_jobs q set message = q.message || jsonb_build_object('result', result)
      where q.msg_id = job.msg_id;
    return 'true';
  end if;
  raise exception 'invalid_operation';
end;
$$;
revoke all on function public.morning_briefing_command(text,jsonb) from public, anon, authenticated;
grant execute on function public.morning_briefing_command(text,jsonb) to authenticated;

-- Keep the last-resort path independent from briefing data, jobs and model output.
create function private.publish_morning_briefing_fallback(recipient uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare candidate record; scheduled_id uuid; processed int := 0; dedupe text;
begin
  for candidate in
    select u.id, m.family_id, day.value as date
    from public.users u join public.memberships m on m.user_id = u.id
    cross join lateral (
      select distinct (instant at time zone 'Asia/Seoul')::date as value
      from (values (now() - interval '5 minutes'), (now())) ticks(instant)
    ) day
    where (recipient is null or recipient = u.id)
      and ((day.value + u.morning_summary_time) at time zone 'Asia/Seoul') > now() - interval '5 minutes'
      and ((day.value + u.morning_summary_time) at time zone 'Asia/Seoul') <= now()
    order by u.id, day.value
  loop
    dedupe := 'morning:' || candidate.id || ':' || candidate.date;
    perform pg_advisory_xact_lock(hashtextextended(dedupe, 5));
    if exists(select from private.notification_schedule_log l where l.dedupe_key = dedupe) then continue; end if;
    insert into public.notifications(user_id, family_id, kind, payload)
      values(candidate.id, candidate.family_id, 'morning_summary',
        private.morning_briefing_redacted(jsonb_build_object('date', candidate.date, 'projectDeadlines',
          private.morning_briefing_project_deadlines(candidate.family_id, candidate.id, candidate.date + 1))))
        returning id into scheduled_id;
    insert into private.notification_schedule_log(dedupe_key, notification_id) values (dedupe, scheduled_id);
    processed := processed + 1;
  end loop;
  return to_jsonb(processed);
end;
$$;
revoke all on function private.publish_morning_briefing_fallback(uuid) from public, anon, authenticated;

create or replace function public.notification_worker(worker_secret text, operation text, input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  expected text;
  notification_id uuid;
  target_user uuid;
  target_family uuid;
  target_event public.events;
  notification_kind text;
  dedupe text;
  result jsonb;
  project_payload jsonb;
  deadline record;
  today date := (now() at time zone 'Asia/Seoul')::date;
begin
  select decrypted_secret into expected from vault.decrypted_secrets where name = 'cron_secret';
  if expected is null or expected = '' or worker_secret is distinct from expected
    then raise exception 'unauthorized'; end if;
  if operation in ('briefing_prepare', 'briefing_publish') then
    return private.morning_briefing_tick(operation, input);
  elsif operation = 'briefing_fallback' then
    return private.publish_morning_briefing_fallback();
  elsif operation = 'briefing_data' then
    return private.morning_briefing_data();
  elsif operation = 'snapshot' then
    return jsonb_build_object(
      'now', now(),
      'briefingVersion', 2,
      'users', coalesce((select jsonb_agg(jsonb_build_object(
        'id', u.id, 'familyId', m.family_id, 'morningTime', u.morning_summary_time
      )) from public.users u join public.memberships m on m.user_id = u.id), '[]'),
      'deadlines', (select coalesce(jsonb_agg(to_jsonb(d) order by d.date, d.kind, d.id), '[]')
        from private.project_deadlines(null, today - 1, today + 1) d),
      'events', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'familyId', e.family_id, 'ownerId', e.owner_id,
        'visibility', e.visibility, 'kind', e.kind, 'startDate', e.start_date, 'endDate', e.end_date,
        'recurrence', e.recurrence, 'recurrenceUntil', e.recurrence_until,
        'exceptions', coalesce((select jsonb_agg(jsonb_build_object(
          'originalDate', x.original_date, 'cancelled', x.cancelled,
          'startDate', x.start_date, 'endDate', x.end_date, 'startTime', x.start_time, 'endTime', x.end_time,
          'isAllDay', x.is_all_day, 'title', xd.title, 'remindBefore', xd.remind_before
        )) from public.event_exceptions x left join public.event_exception_details xd
          on xd.event_id = x.event_id and xd.original_date = x.original_date where x.event_id = e.id
          and (x.original_date between (now() at time zone 'Asia/Seoul')::date - 2
              and (now() at time zone 'Asia/Seoul')::date + 2
            or x.start_date between (now() at time zone 'Asia/Seoul')::date - 2
              and (now() at time zone 'Asia/Seoul')::date + 2)), '[]'),
        'title', d.title, 'startTime', e.start_time, 'endTime', e.end_time, 'isAllDay', e.is_all_day, 'remindBefore', d.remind_before
      )) from public.events e join public.event_details d on d.event_id = e.id
        where (e.recurrence is not null and (e.recurrence_until is null
          or e.recurrence_until >= (now() at time zone 'Asia/Seoul')::date - 1))
          or e.kind = 'dday' or (e.end_date >= ((now() - interval '5 minutes') at time zone 'Asia/Seoul')::date
          and e.start_date <= (now() at time zone 'Asia/Seoul')::date + 1)), '[]')
    );
  elsif operation = 'schedule' then
    target_user := (input->>'userId')::uuid;
    target_family := (input->>'familyId')::uuid;
    notification_kind := input->>'kind';
    if not exists(select 1 from public.memberships where user_id = target_user and family_id = target_family)
      then return 'null'::jsonb; end if;
    if notification_kind = 'event_reminder' then
      select * into target_event from public.events where id = (input->'payload'->>'eventId')::uuid
        and family_id = target_family and (visibility = 'shared' or owner_id = target_user) for share;
      if not found or not private.notification_occurrence_valid(target_event.id, input->'payload'->>'occurrenceDate')
        then return 'null'::jsonb; end if;
    elsif notification_kind in ('project_task_due', 'project_decision_due', 'project_reservation_due') then
      -- Use the same lock as briefing publication before either path records coverage.
      perform pg_advisory_xact_lock(hashtextextended(
        'morning:' || target_user || ':' || ((input->'payload'->>'date')::date - 1), 5));
      if exists(
        select from private.notification_schedule_log l
        join public.notifications n on n.id = l.notification_id
        cross join lateral jsonb_array_elements(n.payload->'projectDeadlines') p
        cross join lateral jsonb_array_elements(p->'items') item
        where l.dedupe_key = 'morning:' || target_user || ':' || ((input->'payload'->>'date')::date - 1)
          and n.user_id = target_user and n.family_id = target_family
          and item->>'id' = input->'payload'->>'projectItemId'
          and item->>'kind' = input->'payload'->>'deadlineKind'
      ) then return 'null'::jsonb; end if;
      select d.* into deadline
      from private.project_deadlines(target_family, (input->'payload'->>'date')::date,
        (input->'payload'->>'date')::date) d
      where d.id = (input->'payload'->>'projectItemId')::uuid
        and d.kind = input->'payload'->>'deadlineKind'
        and (d.kind='task' and d."assigneeKind"='unassigned' or private.project_deadline_recipient(d.kind, d."assigneeKind", d."assigneeId", target_user));
      if not found then return 'null'::jsonb; end if;
      project_payload := jsonb_build_object(
        'projectItemId', deadline.id, 'projectId', deadline."projectId", 'projectTitle', deadline."projectTitle",
        'deadlineKind', deadline.kind, 'projectDeadlineTitle', deadline.title, 'date', deadline.date
      );
    elsif notification_kind = 'morning_summary' then
      project_payload := private.project_morning_summary(target_family, target_user, (input->'payload'->>'date')::date);
      if coalesce(jsonb_array_length(input->'payload'->'eventIds'), 0) = 0 and project_payload is null
        then return 'null'::jsonb; end if;
      project_payload := (input->'payload' - 'projectDeadlineTitle' - 'projectCount')
        || coalesce(project_payload, '{}');
      if exists (
        select 1 from jsonb_array_elements_text(input->'payload'->'eventIds') item
        where not exists(select 1 from public.events e where e.id = item::uuid
          and e.family_id = target_family and (e.visibility = 'shared' or e.owner_id = target_user))
      ) then return 'null'::jsonb; end if;
    else raise exception 'invalid_kind'; end if;
    if notification_kind = 'morning_summary' and exists (
      select 1 from jsonb_array_elements(coalesce(input->'payload'->'occurrences', '[]')) item
      where not private.notification_occurrence_valid((item->>'eventId')::uuid, item->>'originalDate')
    ) then return 'null'::jsonb; end if;
    dedupe := input->>'key';
    -- Serialize competing minute ticks before inserting either row.
    perform pg_advisory_xact_lock(hashtextextended(dedupe, 5));
    if exists(select 1 from private.notification_schedule_log where dedupe_key = dedupe)
      then return 'null'::jsonb; end if;
    if notification_kind='project_task_due' and exists(
      select from public.project_decisions d join private.notification_schedule_log l
        on l.dedupe_key = 'project:' || target_user || ':decision:' || d.id || ':' || (input->'payload'->>'date')
      where d.task_id=(input->'payload'->>'projectItemId')::uuid and d.family_id=target_family
    ) then return 'null'::jsonb; end if;
    insert into public.notifications(user_id, family_id, kind, payload)
      values (target_user, target_family, notification_kind, coalesce(project_payload, input->'payload'))
      returning id into notification_id;
    insert into private.notification_schedule_log(dedupe_key, notification_id) values (dedupe, notification_id);
    return to_jsonb(notification_id);
  elsif operation in ('claim_push', 'claim_briefing_push', 'claim_project_push') then
    -- Refresh project content at claim time and retain successful device claims on retries.
    with candidates as (
      select n.id, case
        when n.kind = 'morning_summary' and n.payload ? 'briefing' then
          (case when private.morning_briefing_shared(n.family_id, n.payload)
            then n.payload - 'personal' - 'personalEventIds' - 'personalTodoIds' - 'personalOccurrences'
            else private.morning_briefing_redacted(n.payload) end)
          || case when n.payload ? 'projectDeadlines' then jsonb_build_object('projectDeadlines',
            private.morning_briefing_project_deadlines(n.family_id, n.user_id,
              (n.payload->>'date')::date + 1, n.payload->'projectDeadlines'))
            else '{}'::jsonb end
        when n.kind = 'morning_summary' then
          (n.payload - 'projectDeadlineTitle' - 'projectCount') || coalesce(
            private.project_morning_summary(n.family_id, n.user_id, (n.payload->>'date')::date), '{}')
        when d.id is not null then n.payload || jsonb_build_object(
          'projectTitle', d."projectTitle", 'projectDeadlineTitle', d.title)
        else n.payload
      end as payload
      from public.notifications n join public.users u on u.id = n.user_id
      left join lateral (
        select d.id, d."projectTitle", d.title
        from private.project_deadlines(n.family_id, (n.payload->>'date')::date, (n.payload->>'date')::date) d
        where n.kind in ('project_task_due', 'project_decision_due', 'project_reservation_due')
          and d.id = (n.payload->>'projectItemId')::uuid and d.kind = n.payload->>'deadlineKind'
          and (d.kind='task' and d."assigneeKind"='unassigned' or private.project_deadline_recipient(d.kind, d."assigneeKind", d."assigneeId", n.user_id))
      ) d on true
      where u.push_enabled and n.created_at > now() - interval '5 minutes'
        and (input->>'notificationId' is null or n.id = (input->>'notificationId')::uuid)
        and (operation = 'claim_push'
          or (operation = 'claim_briefing_push' and n.kind = 'morning_summary' and n.payload ? 'briefing')
          or (operation = 'claim_project_push' and n.kind in ('project_task_due', 'project_decision_due', 'project_reservation_due')))
        and (n.kind <> 'event_reminder' or exists(select 1 from public.events e
          where e.id = (n.payload->>'eventId')::uuid and e.family_id = n.family_id
            and (e.visibility = 'shared' or e.owner_id = n.user_id)
            and private.notification_occurrence_valid(e.id, n.payload->>'occurrenceDate')))
        and (n.kind <> 'morning_summary' or case
          when n.payload ? 'briefing' then true
          else not exists(
            select 1 from jsonb_array_elements_text(n.payload->'eventIds') item
            where not exists(select 1 from public.events e where e.id = item::uuid
              and e.family_id = n.family_id and (e.visibility = 'shared' or e.owner_id = n.user_id)))
        end)
        and (n.kind <> 'morning_summary' or n.payload ? 'briefing' or not exists (
          select 1 from jsonb_array_elements(coalesce(n.payload->'occurrences', '[]')) item
          where not private.notification_occurrence_valid((item->>'eventId')::uuid, item->>'originalDate')
        ))
        and (n.kind not in ('project_task_due', 'project_decision_due', 'project_reservation_due')
          or d.id is not null)
        and exists(select 1 from public.push_subscriptions s where s.user_id = n.user_id
          and (input->>'endpoint' is null or s.endpoint = input->>'endpoint')
          and not exists(select 1 from private.notification_push_log l
            where l.notification_id = n.id and l.endpoint = s.endpoint))
        and exists(select 1 from public.memberships m where m.user_id = n.user_id and m.family_id = n.family_id)
      order by n.created_at limit 20
    ), claimed as (
      insert into private.notification_push_log(notification_id, endpoint)
      select c.id, s.endpoint from candidates c
        join public.notifications n on n.id = c.id
        join public.push_subscriptions s on s.user_id = n.user_id
          and (input->>'endpoint' is null or s.endpoint = input->>'endpoint')
      on conflict do nothing
      returning notification_push_log.notification_id, notification_push_log.endpoint
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', n.id, 'user_id', n.user_id, 'family_id', n.family_id,
      'kind', n.kind, 'payload', candidate.payload, 'read_at', n.read_at, 'created_at', n.created_at,
      'subscriptions', (select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'keys', s.keys))
        from public.push_subscriptions s join claimed c
          on c.notification_id = n.id and c.endpoint = s.endpoint
        where s.user_id = n.user_id)
    )), '[]') into result
      from candidates candidate join public.notifications n on n.id = candidate.id
      where exists(select 1 from claimed c where c.notification_id = n.id);
    return result;
  elsif operation = 'release_push' then
    delete from private.notification_push_log
      where notification_push_log.notification_id = (input->>'notificationId')::uuid
        and endpoint = input->>'endpoint';
    return 'null'::jsonb;
  elsif operation = 'delete_subscription' then
    delete from public.push_subscriptions where endpoint = input->>'endpoint'
      and user_id = (input->>'userId')::uuid;
    return 'null'::jsonb;
  end if;
  raise exception 'invalid_operation';
end;
$$;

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
    delete from pgmq.q_family_agent_jobs q where not (coalesce(q.message->>'kind', '') = 'morning_briefing_v1'
      and (q.message->>'expires')::timestamptz > now()) and not exists(select 1 from public.agent_runs r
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

COMMIT;
