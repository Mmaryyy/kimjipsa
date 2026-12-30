BEGIN;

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
  if operation = 'snapshot' then
    return jsonb_build_object(
      'now', now(),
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
          'startDate', x.start_date, 'endDate', x.end_date, 'startTime', x.start_time,
          'isAllDay', x.is_all_day, 'title', xd.title, 'remindBefore', xd.remind_before
        )) from public.event_exceptions x left join public.event_exception_details xd
          on xd.event_id = x.event_id and xd.original_date = x.original_date where x.event_id = e.id
          and (x.original_date between (now() at time zone 'Asia/Seoul')::date - 2
              and (now() at time zone 'Asia/Seoul')::date + 2
            or x.start_date between (now() at time zone 'Asia/Seoul')::date - 2
              and (now() at time zone 'Asia/Seoul')::date + 2)), '[]'),
        'title', d.title, 'startTime', e.start_time, 'isAllDay', e.is_all_day, 'remindBefore', d.remind_before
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
  elsif operation = 'claim_push' then
    -- Refresh project content at claim time and retain successful device claims on retries.
    with candidates as (
      select n.id, case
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
        and (n.kind <> 'event_reminder' or exists(select 1 from public.events e
          where e.id = (n.payload->>'eventId')::uuid and e.family_id = n.family_id
            and (e.visibility = 'shared' or e.owner_id = n.user_id)
            and private.notification_occurrence_valid(e.id, n.payload->>'occurrenceDate')))
        and (n.kind <> 'morning_summary' or not exists(
          select 1 from jsonb_array_elements_text(n.payload->'eventIds') item
          where not exists(select 1 from public.events e where e.id = item::uuid
            and e.family_id = n.family_id and (e.visibility = 'shared' or e.owner_id = n.user_id))))
        and (n.kind <> 'morning_summary' or not exists (
          select 1 from jsonb_array_elements(coalesce(n.payload->'occurrences', '[]')) item
          where not private.notification_occurrence_valid((item->>'eventId')::uuid, item->>'originalDate')
        ))
        and (n.kind not in ('project_task_due', 'project_decision_due', 'project_reservation_due')
          or d.id is not null)
        and exists(select 1 from public.push_subscriptions s where s.user_id = n.user_id
          and not exists(select 1 from private.notification_push_log l
            where l.notification_id = n.id and l.endpoint = s.endpoint))
        and exists(select 1 from public.memberships m where m.user_id = n.user_id and m.family_id = n.family_id)
      order by n.created_at limit 20
    ), claimed as (
      insert into private.notification_push_log(notification_id, endpoint)
      select c.id, s.endpoint from candidates c
        join public.notifications n on n.id = c.id
        join public.push_subscriptions s on s.user_id = n.user_id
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

delete from pgmq.q_family_agent_jobs where message->>'kind' = 'morning_briefing_v1';
-- The old app reads only the original morning-summary shape.
update public.notifications set payload = jsonb_build_object('date', payload->'date', 'count', 0)
  where kind = 'morning_summary' and payload ? 'briefing';
drop trigger morning_briefing_event_visibility on public.events;
drop trigger morning_briefing_occurrence_cancelled on public.event_exceptions;
drop trigger morning_briefing_todo_visibility on public.todos;
drop function private.redact_morning_briefings();
drop function public.morning_briefing_command(text,jsonb);
drop function private.morning_briefing_tick(text,jsonb);
drop function private.morning_briefing_data();
drop function private.morning_briefing_project_deadlines(uuid,uuid,date,jsonb);
drop function private.morning_briefing_shared(uuid,jsonb);
drop function private.publish_morning_briefing_fallback(uuid);
drop function private.morning_briefing_redacted(jsonb);
drop function private.validate_morning_briefing(jsonb,jsonb);

notify pgrst, 'reload schema';

COMMIT;
