-- ADR-0024 RT2, CAL-04/14/18, SCN-CAL-2/11.
-- Use a disposable local DB with Realtime initialized by a WebSocket connection.
begin;

create temp table seen_calendar_signals (id uuid primary key);

create function pg_temp.expect_calendar_signals(expected_topic text, expected_channels text[])
returns void language plpgsql as $$
declare
  channels text[];
begin
  select array(
    select distinct m.topic from realtime.messages m
    where m.event = 'change' and m.id not in (select id from seen_calendar_signals)
    order by m.topic
  ) into channels;
  if channels is distinct from array(select t from unnest(expected_channels) t order by t) then
    raise exception 'Expected channels %, got %', expected_channels, channels;
  end if;
  if exists (
    select 1 from realtime.messages m
    where m.event = 'change' and m.id not in (select id from seen_calendar_signals)
      and (m.extension, m.private, m.payload) is distinct from
        ('broadcast', true, jsonb_build_object('topic', expected_topic))
  ) then
    raise exception 'Expected only a private % signal', expected_topic;
  end if;
  insert into seen_calendar_signals
    select m.id from realtime.messages m where m.event = 'change'
    on conflict do nothing;
end;
$$;

do $$
declare
  author uuid := gen_random_uuid();
  partner uuid := gen_random_uuid();
  household uuid := gen_random_uuid();
  family_channel text := 'family:' || household::text || ':changes';
  author_channel text := 'user:' || author::text || ':changes';
  category uuid;
  event_id uuid;
  task_id uuid;
  day date := date '2026-11-30';
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename in ('events', 'todo_changes')
  ) or to_regclass('public.todo_changes') is not null then
    raise exception 'Legacy calendar Realtime must be removed';
  end if;

  insert into auth.users(id) values (author), (partner);
  insert into public.users(id, provider, provider_user_id, display_name,
    terms_accepted_at, privacy_accepted_at, terms_version)
    values (author, 'google', author::text, '작성자', now(), now(), 'test'),
      (partner, 'google', partner::text, '배우자', now(), now(), 'test');
  insert into public.families(id, name) values (household, '일정 신호');
  insert into public.memberships(user_id, family_id, role)
    values (author, household, 'admin'), (partner, household, 'member');
  select id into category from public.event_categories where family_id = household limit 1;
  insert into seen_calendar_signals select id from realtime.messages where event = 'change';
  perform set_config('request.jwt.claim.sub', author::text, true);

  set local role authenticated;
  perform public.write_todo('{"action":"save","item":{"title":"공유 할 일","visibility":"shared"}}');
  reset role;
  perform pg_temp.expect_calendar_signals('todos', array[family_channel]);

  set local role authenticated;
  task_id := public.write_todo('{"action":"save","item":{"title":"개인 할 일","visibility":"private"}}');
  reset role;
  perform pg_temp.expect_calendar_signals('todos', array[author_channel]);

  set local role authenticated;
  perform public.write_todo(jsonb_build_object('action', 'set_done', 'id', task_id, 'done', true));
  reset role;
  perform pg_temp.expect_calendar_signals('todos', array[author_channel]);

  update public.todos set visibility = 'shared' where id = task_id;
  perform pg_temp.expect_calendar_signals('todos', array[author_channel, family_channel]);
  update public.todos set title = '공유 할 일' where id = task_id;
  perform pg_temp.expect_calendar_signals('todos', array[family_channel]);
  update public.todos set visibility = 'private' where id = task_id;
  perform pg_temp.expect_calendar_signals('todos', array[author_channel, family_channel]);
  delete from public.todos where id = task_id;
  perform pg_temp.expect_calendar_signals('todos', array[author_channel]);

  set local role authenticated;
  event_id := public.save_event(null, '개인 일정', '', '', category, 'private',
    day, day, time '10:00', time '11:00', false);
  reset role;
  perform pg_temp.expect_calendar_signals('events', array[author_channel, family_channel]);

  set local role authenticated;
  perform public.save_event(event_id, '개인 제목', '개인 장소', '개인 메모', category, 'private',
    day, day, time '10:00', time '11:00', false);
  reset role;
  perform pg_temp.expect_calendar_signals('events', array[author_channel]);

  set local role authenticated;
  perform public.save_event(event_id, '개인 제목', '개인 장소', '개인 메모', category, 'private',
    day, day, time '11:00', time '12:00', false, event_recurrence => 'weekly');
  reset role;
  perform pg_temp.expect_calendar_signals('events', array[family_channel]);

  set local role authenticated;
  perform public.save_event(event_id, '회차 변경', '새 장소', '새 메모', category, 'private',
    day + 7, day + 7, time '11:00', time '12:00', false,
    event_recurrence => 'weekly', occurrence_date => day + 7, edit_scope => 'single');
  reset role;
  perform pg_temp.expect_calendar_signals('events', array[author_channel]);

  set local role authenticated;
  perform public.save_event(event_id, '회차 다시 변경', '다른 장소', '다른 메모', category, 'private',
    day + 7, day + 7, time '11:00', time '12:00', false,
    event_recurrence => 'weekly', occurrence_date => day + 7, edit_scope => 'single');
  reset role;
  perform pg_temp.expect_calendar_signals('events', array[author_channel]);

  set local role authenticated;
  perform public.save_event(event_id, '회차 다시 변경', '다른 장소', '다른 메모', category, 'private',
    day + 7, day + 7, time '12:00', time '13:00', false,
    event_recurrence => 'weekly', occurrence_date => day + 7, edit_scope => 'single');
  reset role;
  perform pg_temp.expect_calendar_signals('events', array[family_channel]);

  delete from public.events e where e.id = event_id;
  perform pg_temp.expect_calendar_signals('events', array[family_channel]);

  update public.event_categories set sort_order = sort_order + 1 where id = category;
  perform pg_temp.expect_calendar_signals('event-categories', array[family_channel]);

  perform set_config('realtime.topic', author_channel, true);
  set local role authenticated;
  if not exists (select 1 from realtime.messages where topic = author_channel) then
    raise exception 'The author cannot receive their own channel';
  end if;
  begin
    insert into realtime.messages (topic, extension, event, private, payload)
      values (author_channel, 'broadcast', 'change', true, '{"topic":"todos"}');
    raise exception 'The author can publish a change signal';
  exception when insufficient_privilege then
    null;
  end;
  perform set_config('realtime.topic', author_channel || ':extra', true);
  if exists (select 1 from realtime.messages where topic = author_channel) then
    raise exception 'The topic was not matched exactly';
  end if;
  perform set_config('realtime.topic', author_channel, true);
  perform set_config('request.jwt.claim.sub', partner::text, true);
  if exists (select 1 from realtime.messages where topic = author_channel) then
    raise exception 'A family member can receive the author channel';
  end if;
  reset role;
end;
$$;

rollback;
