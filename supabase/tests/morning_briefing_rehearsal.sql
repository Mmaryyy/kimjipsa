-- Run after applying the migration and before deploying the new app.
-- Only synthetic public rows participate. All writes roll back within this statement.
DO $rehearsal$
<<rehearsal>>
declare
  member record;
  event_id uuid := gen_random_uuid();
  todo_id uuid := gen_random_uuid();
  fixture_project uuid := gen_random_uuid();
  fixture_task uuid := gen_random_uuid();
  other_member uuid;
  legacy_task uuid := gen_random_uuid();
  legacy_notice jsonb;
  legacy_candidate jsonb;
  task_candidate jsonb;
  notice_id uuid := gen_random_uuid();
  fixture jsonb := '{"briefing":{"push":"비공개 전 시험제목","opening":"AI 시험제목 재서술","paragraphs":["시험제목 상세"],"source":"ai","count":1}}';
  model jsonb := '{"limit":54,"sample":[{"count":1,"items":[{"title":"시험 일정"}]}],"required":{"push":[1],"opening":[1]}}';
  valid_copy jsonb := '{"push":"오늘 시험 일정을 먼저 살펴보세요.","opening":"오늘은 시험 일정을 챙겨 주세요.","pushFacts":[1],"openingFacts":[1]}';
  source_table regclass;
  kst timestamp := date_trunc('minute', now() at time zone 'Asia/Seoul');
  schedule_key text;
  fixture_notice uuid;
  candidate jsonb;
  claimed jsonb;
  probe jsonb;
  worker_id uuid;
  queue_id bigint := -1 - floor(random() * 1000000000)::bigint;
  secret text;
  endpoint text := 'https://fcm.googleapis.com/rehearsal-' || gen_random_uuid();
  started timestamptz := clock_timestamp();

begin
  if to_regprocedure('private.validate_morning_briefing(jsonb,jsonb)') is null then
    raise exception 'Apply the morning briefing migration before running this rehearsal';
  end if;
  if not has_function_privilege('private.validate_morning_briefing(jsonb,jsonb)', 'execute')
    or not has_function_privilege('private.morning_briefing_data()', 'execute')
    or not has_function_privilege('private.morning_briefing_tick(text,jsonb)', 'execute')
    or not has_function_privilege('private.publish_morning_briefing_fallback(uuid)', 'execute') then
    raise exception 'SQL Editor role lacks execute on private briefing functions';
  end if;
  foreach source_table in array array['public.events'::regclass,'public.event_exceptions'::regclass,'public.todos'::regclass,'public.notifications'::regclass,'public.projects'::regclass,'public.project_tasks'::regclass] loop
    if not (has_table_privilege(source_table, 'select') and has_table_privilege(source_table, 'insert')
      and has_table_privilege(source_table, 'update') and has_table_privilege(source_table, 'delete')) then
      raise exception 'SQL Editor role lacks fixture permissions on %', source_table;
    end if;
  end loop;
  if not has_table_privilege('private.notification_schedule_log', 'select')
    or not has_table_privilege('public.users', 'update') or not has_table_privilege('public.users', 'select') then
    raise exception 'SQL Editor role lacks schedule-log read or fixture user update permission';
  end if;
  select m.user_id, m.family_id into member from public.memberships m
    order by exists(select from private.notification_schedule_log l
      where l.dedupe_key = 'morning:' || m.user_id || ':' || kst::date), m.user_id limit 1;
  if not found then raise exception 'Rehearsal needs one existing household member for fixture foreign keys'; end if;
  schedule_key := 'morning:' || member.user_id || ':' || kst::date;
  if has_function_privilege('anon', 'public.morning_briefing_command(text,jsonb)', 'execute') then
    raise exception 'anon can call the briefing gateway';
  end if;

  if private.validate_morning_briefing(model, valid_copy) is distinct from valid_copy - 'pushFacts' - 'openingFacts'
    or private.validate_morning_briefing(model, valid_copy || '{"openingFacts":[]}') is not null
    or private.validate_morning_briefing(model, valid_copy || '{"opening":"25개 일정"}') is not null
    or private.validate_morning_briefing(model, valid_copy || '{"opening":"https://example.test"}') is not null
    or private.validate_morning_briefing(model || '{"limit":38,"sample":[{"count":0}]}', valid_copy || jsonb_build_object('push', repeat('가', 39))) is not null
    or private.validate_morning_briefing(model, valid_copy || '{"extra":true}') is not null then
    raise exception 'Incorrect AI draft validation';
  end if;
  begin
    perform set_config('lock_timeout', '2s', true);
    perform set_config('statement_timeout', '10s', true);
    insert into public.events(id,family_id,owner_id,visibility,kind,start_date,end_date,is_all_day)
      values(event_id,member.family_id,member.user_id,'shared','event',current_date,current_date,true);
    insert into public.todos(id,family_id,title,visibility)
      values(todo_id,member.family_id,'공유 시험제목','shared');
    insert into public.notifications(id,family_id,user_id,kind,payload)
      values(notice_id,member.family_id,member.user_id,'morning_summary',
        fixture || jsonb_build_object('eventIds',jsonb_build_array(event_id)));
    update public.events set visibility = 'private' where id = event_id;
    if not exists(select from public.notifications where id = notice_id
      and payload->'briefing'->>'source' = 'rules' and payload::text not like '%시험제목%') then
      raise exception 'Private event text survived in stored briefing';
    end if;
    update public.events set visibility = 'shared' where id = event_id;
    update public.notifications set payload = fixture || jsonb_build_object('eventIds',jsonb_build_array(event_id))
      where id = notice_id;
    update public.notifications set payload = payload || jsonb_build_object('occurrences',
      jsonb_build_array(jsonb_build_object('eventId',event_id,'originalDate',current_date))) where id = notice_id;
    insert into public.event_exceptions(event_id,original_date,family_id,cancelled,start_date,end_date,is_all_day)
      values(event_id,current_date,member.family_id,true,current_date,current_date,true);
    if exists(select from public.notifications where id = notice_id and payload::text like '%시험제목%') then
      raise exception 'Cancelled occurrence text survived in stored briefing';
    end if;
    update public.notifications set payload = fixture || jsonb_build_object('eventIds',jsonb_build_array(event_id))
      where id = notice_id;
    delete from public.events where id = event_id;
    if exists(select from public.notifications where id = notice_id and payload::text like '%시험제목%') then
      raise exception 'Deleted event text survived in stored briefing';
    end if;
    update public.notifications set payload = fixture || jsonb_build_object('todoIds',jsonb_build_array(todo_id))
      where id = notice_id;
    update public.todos set visibility = 'private', owner_id = member.user_id where id = todo_id;
    if exists(select from public.notifications where id = notice_id and payload::text like '%시험제목%') then
      raise exception 'Private todo text survived in stored briefing';
    end if;
    update public.todos set visibility = 'shared' where id = todo_id;
    update public.notifications set payload = fixture || jsonb_build_object('todoIds',jsonb_build_array(todo_id))
      where id = notice_id;
    delete from public.todos where id = todo_id;
    if exists(select from public.notifications where id = notice_id and payload::text like '%시험제목%') then
      raise exception 'Deleted todo text survived in stored briefing';
    end if;

    -- Reuse a member only as a foreign key; temporarily set the due minute.
    update public.users set morning_summary_time = kst::time, push_enabled = true where id = member.user_id;
    insert into public.todos(id,family_id,title,visibility,owner_id)
      values(todo_id,member.family_id,'개인 시험 할 일','private',member.user_id);
    if not exists(select from jsonb_array_elements(private.morning_briefing_data()) d where d->>'id' = todo_id::text
      and d->>'ownerId' = member.user_id::text) then raise exception 'Private briefing input lacks ownership'; end if;
    if not exists(select from private.notification_schedule_log where dedupe_key = schedule_key) then
      insert into public.projects(id,family_id,title)
        values(fixture_project,member.family_id,'결혼 준비 시험');
      insert into public.project_tasks(id,family_id,project_id,title,assignee_kind,due_on)
        values(fixture_task,member.family_id,fixture_project,'스냅 작가 확정','together',kst::date + 1),
          (gen_random_uuid(),member.family_id,fixture_project,'식사 메뉴 확정','unassigned',kst::date + 1);
      select m.user_id into other_member from public.memberships m
        where m.family_id = member.family_id and m.user_id <> member.user_id limit 1;
      if found then
        insert into public.project_tasks(id,family_id,project_id,title,assignee_kind,assignee_id,due_on)
          values(gen_random_uuid(),member.family_id,fixture_project,'다른 구성원 몫','member',other_member,kst::date + 1);
      end if;
      task_candidate := jsonb_build_object(
        'userId',member.user_id,'familyId',member.family_id,'kind','project_task_due',
        'key','project:' || member.user_id || ':task:' || fixture_task || ':' || (kst::date + 1),
        'payload',jsonb_build_object('date',kst::date + 1,'projectItemId',fixture_task,'deadlineKind','task'));
      if has_schema_privilege('vault', 'usage') and has_table_privilege((select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'vault' and c.relname = 'decrypted_secrets'), 'select') then
        select decrypted_secret into secret from vault.decrypted_secrets where name = 'cron_secret';
      end if;
      if secret is not null and secret <> '' then
        insert into public.project_tasks(id,family_id,project_id,title,assignee_kind,due_on)
          values(legacy_task,member.family_id,fixture_project,'이미 안내한 마감','together',kst::date + 1);
        legacy_candidate := task_candidate || jsonb_build_object(
          'key','project:' || member.user_id || ':task:' || legacy_task || ':' || (kst::date + 1),
          'payload',(task_candidate->'payload') || jsonb_build_object('projectItemId',legacy_task));
        legacy_notice := public.notification_worker(secret,'schedule',legacy_candidate);
        if jsonb_typeof(legacy_notice) is distinct from 'string' then raise exception 'Uncovered deadline was lost'; end if;
      end if;
      candidate := jsonb_build_array(jsonb_build_object(
        'userId', member.user_id, 'familyId', member.family_id, 'date', kst::date, 'due', kst at time zone 'Asia/Seoul',
        'briefing', fixture->'briefing', 'personal', jsonb_build_array('개인 시험 할 일'),
        'personalTodoIds', jsonb_build_array(todo_id)));
      if private.morning_briefing_tick('briefing_publish', candidate) <> '1'::jsonb
        or private.morning_briefing_tick('briefing_publish', candidate) <> '0'::jsonb
        or private.publish_morning_briefing_fallback(member.user_id) <> '0'::jsonb
        then raise exception 'Briefing publish or daily deduplication failed'; end if;
      select notification_id into strict fixture_notice from private.notification_schedule_log where dedupe_key = schedule_key;
      if not exists(select from public.notifications where id = fixture_notice and user_id = member.user_id
        and payload->'personal' = '["개인 시험 할 일"]'::jsonb and payload->'briefing'->>'source' = 'rules')
      then raise exception 'Personal detail or rules fallback was not saved correctly'; end if;
      if not exists(select from public.notifications n
        cross join lateral jsonb_array_elements(n.payload->'projectDeadlines') p
        where n.id = fixture_notice and p->>'id' = fixture_project::text
          and jsonb_array_length(p->'items') = 2 and p->'items' @> jsonb_build_array(jsonb_build_object('id',fixture_task)))
        then raise exception 'Project deadline grouping or legacy deduplication failed'; end if;
      if secret is not null and secret <> '' then
        if public.notification_worker(secret,'schedule',task_candidate) <> 'null'::jsonb
          or not exists(select from public.notifications where id = (legacy_notice #>> '{}')::uuid)
          then raise exception 'Covered deadline produced a separate row or existing notice disappeared'; end if;
      end if;
      if secret is not null and secret <> '' and has_table_privilege('public.push_subscriptions', 'insert') then
        insert into public.push_subscriptions(user_id,endpoint,keys)
          values(member.user_id,endpoint,jsonb_build_object('auth',repeat('a',22),'p256dh',repeat('a',87)));
        probe := jsonb_build_object('notificationId', fixture_notice, 'endpoint', endpoint);
        if other_member is not null then
          update public.project_tasks set assignee_kind = 'member', assignee_id = other_member where id = fixture_task;
        end if;
        claimed := public.notification_worker(secret,'claim_briefing_push',probe);
        if other_member is not null and exists(
          select from jsonb_array_elements(claimed->0->'payload'->'projectDeadlines') p
          where p->>'id' = fixture_project::text and p->'items' @> jsonb_build_array(jsonb_build_object('id', fixture_task))
        ) then raise exception 'Push included a reassigned deadline'; end if;
        if jsonb_array_length(claimed) <> 1 or claimed->0->'payload' ? 'personal'
          or claimed->0->'payload' ? 'personalTodoIds'
          or not claimed->0->'payload'->'projectDeadlines' @> jsonb_build_array(jsonb_build_object('id',fixture_project))
          or claimed->0->'subscriptions'->0->>'endpoint' is distinct from endpoint
          or public.notification_worker(secret,'claim_briefing_push',probe) <> '[]'::jsonb
          then raise exception 'Push scope, personal stripping or device deduplication failed'; end if;
      else
        raise notice 'SKIP scoped push claim: fixture subscription or Vault read unavailable';
      end if;
      delete from public.notifications where id = fixture_notice;
      if private.publish_morning_briefing_fallback(member.user_id) <> '1'::jsonb
        or private.publish_morning_briefing_fallback(member.user_id) <> '0'::jsonb
        then raise exception 'Independent fallback or daily deduplication failed'; end if;
      select notification_id into strict fixture_notice from private.notification_schedule_log where dedupe_key = schedule_key;
    else
      raise notice 'SKIP tick and device claim: all members already have a briefing for today';
    end if;

    if clock_timestamp() - started > interval '10 seconds' then raise exception 'Rehearsal exceeded 10 seconds'; end if;
    -- An isolated queue row uses an explicit negative identity, so no sequence can advance.
    -- Without INSERT permission, only scoped no-match and wrong-lease paths can be checked.
    if has_table_privilege('public.agent_workers', 'select') then
      select id into worker_id from public.agent_workers where enabled and family_id = member.family_id limit 1;
    end if;
    if worker_id is not null and has_function_privilege('public.morning_briefing_command(text,jsonb)', 'execute') then
      perform set_config('request.jwt.claim.sub', worker_id::text, true);
      if public.morning_briefing_command('claim', jsonb_build_object('id', queue_id)) <> 'null'::jsonb
        or public.morning_briefing_command('complete', jsonb_build_object('id', queue_id, 'lease', gen_random_uuid())) <> 'null'::jsonb
        then raise exception 'Gateway matched a nonexistent fixture'; end if;
      if has_schema_privilege('pgmq', 'usage') and has_table_privilege((select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'pgmq' and c.relname = 'q_family_agent_jobs'), 'insert') then
        insert into pgmq.q_family_agent_jobs(msg_id,vt,message) overriding system value
          values(queue_id,now(),jsonb_build_object('kind','morning_briefing_v1', 'familyId',member.family_id,
            'userId',member.user_id,'due',clock_timestamp() + interval '2 minutes',
            'expires',clock_timestamp() + interval '5 minutes','model',model));
        claimed := public.morning_briefing_command('claim', jsonb_build_object('id', queue_id));
        if claimed->>'id' is distinct from queue_id::text
          or public.morning_briefing_command('claim', jsonb_build_object('id', queue_id)) <> 'null'::jsonb
          or public.morning_briefing_command('complete', jsonb_build_object('id',queue_id,'lease',gen_random_uuid(),'result',valid_copy)) <> 'null'::jsonb
          or public.morning_briefing_command('complete', jsonb_build_object('id',queue_id,'lease',claimed->'lease','result',valid_copy)) <> 'true'::jsonb
          then raise exception 'Gateway lease or completion failed'; end if;
      else
        raise notice 'SKIP matching AI claim and complete: pgmq fixture INSERT unavailable';
      end if;
    else
      raise notice 'SKIP AI claim and complete: no enabled gateway or worker registry read access';
    end if;
    if clock_timestamp() - started > interval '10 seconds' then raise exception 'Rehearsal exceeded 10 seconds'; end if;

    raise exception 'rollback successful rehearsal' using errcode = 'ZB001';
  exception when sqlstate 'ZB001' then
    null;
  end;
  if exists(select from public.projects where id = fixture_project)
    or exists(select from public.event_exceptions where event_exceptions.event_id = rehearsal.event_id)
    or exists(select from public.events where id = event_id)
    or exists(select from public.todos where id = todo_id)
    or exists(select from public.notifications where id in (notice_id,fixture_notice)) then
    raise exception 'Rehearsal left fixture rows behind';
  end if;
  raise notice 'Morning briefing rehearsal passed. All changes rolled back.';
end;
$rehearsal$;
