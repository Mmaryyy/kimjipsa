-- ADR-0024 RT2, CAL-04/05/14/18.
begin;

create policy user_changes_receive on realtime.messages for select to authenticated
  using (
    extension = 'broadcast'
    and topic = (select realtime.topic())
    and topic = 'user:' || (select auth.uid())::text || ':changes'
  );

create function private.send_change(channel text, change_topic text) returns void
language plpgsql set search_path = '' as $$
declare
  violated_constraint text;
begin
  -- realtime.send adds an id to object payloads.
  insert into realtime.messages (topic, extension, event, private, payload)
    values (channel, 'broadcast', 'change', true, jsonb_build_object('topic', change_topic));
exception when check_violation then
  -- Realtime creates the daily partition when clients connect.
  get stacked diagnostics violated_constraint = constraint_name;
  if violated_constraint <> '' then raise; end if;
  raise warning 'Change broadcast was skipped: %', sqlerrm;
end;
$$;

create or replace function private.send_family_change(family uuid, change_topic text) returns void
language sql set search_path = '' as $$
  select private.send_change('family:' || family::text || ':changes', change_topic);
$$;

create function private.signal_calendar_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  changed_rows text;
  targets text;
  channel text;
  change_topic text := tg_argv[0];
  pending_events text[];
begin
  case tg_op
    when 'INSERT' then changed_rows := 'table new_rows';
    when 'DELETE' then changed_rows := 'table old_rows';
    else
      if tg_table_name = 'event_categories' then
        -- Re-saving a custom color can change the recent color order.
        changed_rows := 'table old_rows union table new_rows';
      else
        changed_rows := '(table old_rows except table new_rows)
                          union all (table new_rows except table old_rows)';
      end if;
  end case;

  case tg_table_name
    when 'events', 'event_categories' then
      targets := 'select distinct ''family:'' || family_id || '':changes'' from changed';
    when 'todos' then
      targets := 'select distinct case when visibility = ''shared''
                    then ''family:'' || family_id || '':changes''
                    else ''user:'' || owner_id || '':changes'' end from changed';
    when 'event_exceptions' then
      -- A details-only override can materialize an occurrence with its original timing.
      targets := 'select distinct ''family:'' || c.family_id || '':changes''
        from changed c join public.events e on (e.id, e.family_id) = (c.event_id, c.family_id)
        where private.is_event_occurrence(e, c.original_date)
          and (c.cancelled or (c.start_date, c.end_date, c.start_time, c.end_time, c.is_all_day)
            is distinct from (c.original_date, c.original_date + (e.end_date - e.start_date),
              e.start_time, e.end_time, e.is_all_day))';
      if tg_op = 'DELETE' then
        -- The override OLD row also accounts for any cascaded occurrence details.
        targets := targets || ' union select distinct case when e.visibility = ''shared''
                    then ''family:'' || e.family_id || '':changes''
                    else ''user:'' || e.owner_id || '':changes'' end
          from changed c join public.events e on (e.id, e.family_id) = (c.event_id, c.family_id)';
      end if;
    else
      -- Cascaded detail deletes have no parent here. The parent DELETE signals from OLD.
      targets := 'select distinct case when e.visibility = ''shared''
                    then ''family:'' || e.family_id || '':changes''
                    else ''user:'' || e.owner_id || '':changes'' end
        from changed c join public.events e on (e.id, e.family_id) = (c.event_id, c.family_id)';
      if tg_table_name = 'event_exception_details' then
        targets := targets || ' join public.event_exceptions x
          on (x.event_id, x.family_id, x.original_date) = (c.event_id, c.family_id, c.original_date)';
      end if;
  end case;

  if change_topic = 'events' then
    pending_events := nullif(current_setting('kimjipsa.event_change_channels', true), '')::text[];
  end if;
  for channel in execute 'with changed as (' || changed_rows || ') ' || targets loop
    if pending_events is null then
      perform private.send_change(channel, change_topic);
    elsif not (channel = any(pending_events)) then
      pending_events := array_append(pending_events, channel);
      perform set_config('kimjipsa.event_change_channels', pending_events::text, true);
    end if;
  end loop;
  return null;
end;
$$;

revoke all on function private.send_change(text, text), private.signal_calendar_change()
  from public, anon, authenticated;

do $$
declare
  table_name text;
  change_topic text;
begin
  foreach table_name in array array[
    'events', 'event_details', 'event_exceptions', 'event_exception_details', 'event_categories', 'todos'
  ] loop
    change_topic := case table_name
      when 'event_categories' then 'event-categories'
      when 'todos' then 'todos'
      else 'events'
    end;
    execute format(
      'create trigger signal_calendar_insert after insert on public.%I
       referencing new table as new_rows for each statement execute function private.signal_calendar_change(%L)',
      table_name, change_topic
    );
    execute format(
      'create trigger signal_calendar_update after update on public.%I
       referencing old table as old_rows new table as new_rows
       for each statement execute function private.signal_calendar_change(%L)',
      table_name, change_topic
    );
    execute format(
      'create trigger signal_calendar_delete after delete on public.%I
       referencing old table as old_rows for each statement execute function private.signal_calendar_change(%L)',
      table_name, change_topic
    );
  end loop;
end;
$$;

-- Confirming a batch can run multiple event RPCs in one transaction.
create or replace function private.execute_agent_actions(family uuid, actor uuid, scope text, actions jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  started boolean := private.begin_inventory_change_batch();
  channels text[];
  channel text;
  result jsonb;
begin
  perform set_config('kimjipsa.event_change_channels', '{}', true);
  result := private.execute_agent_actions_with_unbatched_inventory(family, actor, scope, actions);
  channels := current_setting('kimjipsa.event_change_channels')::text[];
  perform set_config('kimjipsa.event_change_channels', '', true);
  foreach channel in array channels loop
    perform private.send_change(channel, 'events');
  end loop;
  perform private.finish_inventory_change_batch(started);
  return result;
end;
$$;

-- Validate an occurrence without inserting a temporary event into either Realtime stream.
create function private.validate_event_fields(
  family uuid, event_title text, event_category_id uuid, event_visibility text,
  event_start_date date, event_end_date date, event_start_time time, event_end_time time,
  event_is_all_day boolean, event_kind text, event_dday_style text,
  event_celebrate_message text, event_remind_before integer
) returns void language plpgsql set search_path = '' as $$
begin
  if event_remind_before is not null and event_remind_before not in (10, 30, 60, 1440)
    then raise exception 'invalid_event'; end if;
  if event_kind is null or event_kind not in ('event', 'dday') or
     event_dday_style is null or event_dday_style not in ('normal', 'celebrate') or
     (event_kind = 'dday' and (event_start_date <> event_end_date or not event_is_all_day)) or
     (event_kind = 'event' and (event_dday_style <> 'normal' or coalesce(event_celebrate_message, '') <> ''))
     then raise exception 'invalid_event'; end if;
  if event_title is null or length(btrim(event_title)) = 0 or
     event_visibility is null or event_visibility not in ('shared', 'private') or
     event_start_date is null or event_end_date is null or event_end_date < event_start_date or
     (event_start_date = event_end_date and event_start_time is not null and event_end_time is not null
       and event_end_time <= event_start_time) or
     (event_is_all_day and (event_start_time is not null or event_end_time is not null)) or
     event_is_all_day is null then raise exception 'invalid_event'; end if;
  if not exists(select 1 from public.event_categories where id = event_category_id and family_id = family)
    then raise exception 'category_not_found'; end if;
end;
$$;
revoke all on function private.validate_event_fields(
  uuid, text, uuid, text, date, date, time, time, boolean, text, text, text, integer
) from public, anon, authenticated;

create or replace function private.save_event_base(
  event_id uuid, event_title text, event_place text, event_memo text,
  event_category_id uuid, event_visibility text, event_start_date date,
  event_end_date date, event_start_time time, event_end_time time, event_is_all_day boolean,
  event_kind text default 'event', event_dday_style text default 'normal',
  event_celebrate_message text default '', event_remind_before integer default 30,
  event_occurrence_date date default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  family uuid := private.current_family_id();
  target public.events;
  saved_id uuid;
  previous_title text;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if family is null then raise exception 'family_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(family::text, 3));
  perform private.validate_event_fields(family, event_title, event_category_id, event_visibility,
    event_start_date, event_end_date, event_start_time, event_end_time, event_is_all_day,
    event_kind, event_dday_style, event_celebrate_message, event_remind_before);
  if event_id is null then
    insert into public.events(
      family_id, owner_id, visibility, start_date, end_date,
      start_time, end_time, is_all_day, kind
    )
      values (family, auth.uid(), event_visibility, event_start_date, event_end_date,
        event_start_time, event_end_time, event_is_all_day, event_kind)
      returning id into saved_id;
    insert into public.event_details(
      event_id, family_id, title, place, memo, category_id,
      dday_style, celebrate_message, remind_before
    )
      values (saved_id, family, btrim(event_title), coalesce(event_place, ''),
        coalesce(event_memo, ''), event_category_id, event_dday_style,
        coalesce(event_celebrate_message, ''), event_remind_before);
  else
    select * into target from public.events where id = event_id and family_id = family for update;
    if not found then raise exception 'event_not_found'; end if;
    if target.visibility = 'private' and target.owner_id is distinct from auth.uid()
      then raise exception 'event_forbidden'; end if;
    if event_visibility = 'private' and target.owner_id is distinct from auth.uid()
      then raise exception 'event_forbidden'; end if;
    select title into previous_title from public.event_details
      where event_details.event_id = save_event_base.event_id;
    update public.events set visibility = event_visibility, start_date = event_start_date,
      end_date = event_end_date, start_time = event_start_time, end_time = event_end_time,
      is_all_day = event_is_all_day, kind = event_kind where id = event_id
      and (target.visibility = 'shared' or
        (target.visibility, target.start_date, target.end_date, target.start_time,
          target.end_time, target.is_all_day, target.kind) is distinct from
        (event_visibility, event_start_date, event_end_date, event_start_time,
          event_end_time, event_is_all_day, event_kind));
    update public.event_details set title = btrim(event_title), place = coalesce(event_place, ''),
      memo = coalesce(event_memo, ''), category_id = event_category_id,
      dday_style = event_dday_style, celebrate_message = coalesce(event_celebrate_message, ''),
      remind_before = event_remind_before
      where event_details.event_id = save_event_base.event_id;
    saved_id := event_id;
  end if;
  if event_visibility = 'private' then
    -- Clear prior content before inserting the permitted, previously shared title.
    update public.notifications set payload = payload - 'eventTitle'
      where family_id = family and payload->>'eventId' = saved_id::text;
  end if;
  if event_id is not null and target.visibility <> event_visibility then
    perform private.notify_event_change(saved_id, family, 'event_participants_changed',
      case when target.visibility = 'shared' then previous_title else btrim(event_title) end,
      event_occurrence_date);
  elsif event_visibility = 'shared' then
    perform private.notify_event_change(saved_id, family,
      case when event_id is null then 'event_created' else 'event_updated' end,
      btrim(event_title), event_occurrence_date);
  end if;
  return saved_id;
end;
$$;
create or replace function public.save_event(
  event_id uuid, event_title text, event_place text, event_memo text,
  event_category_id uuid, event_visibility text, event_start_date date,
  event_end_date date, event_start_time time, event_end_time time, event_is_all_day boolean,
  event_kind text default 'event', event_dday_style text default 'normal',
  event_celebrate_message text default '', event_remind_before integer default 30,
  event_recurrence text default null, occurrence_date date default null, edit_scope text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  family uuid := private.current_family_id();
  target public.events;
  saved_id uuid;
  write_id uuid := event_id;
  split boolean := false;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if family is null then raise exception 'family_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(family::text, 3));
  if event_recurrence is not null
    and (event_recurrence not in ('daily','weekly','monthly','yearly') or event_kind <> 'event')
    then raise exception 'invalid_event'; end if;
  if event_id is not null then
    select * into target from public.events where id = event_id and family_id = family for update;
    if not found then raise exception 'event_not_found'; end if;
    if (target.visibility = 'private' or event_visibility = 'private') and target.owner_id is distinct from auth.uid()
      then raise exception 'event_forbidden'; end if;
    if target.recurrence is not null then
      if edit_scope = 'following' and event_recurrence is not null and target.recurrence_until < event_start_date
        then raise exception 'invalid_event'; end if;
      if occurrence_date is null or not private.is_event_occurrence(target, occurrence_date) or
        edit_scope is null or edit_scope not in ('single','following') then raise exception 'invalid_event'; end if;
      -- Visibility is always a series-wide operation; its contents and dates stay on the selected scope.
      if target.visibility <> event_visibility then
        perform private.save_event_base(target.id,
          (select title from public.event_details where event_details.event_id = target.id),
          (select place from public.event_details where event_details.event_id = target.id),
          (select memo from public.event_details where event_details.event_id = target.id),
          (select category_id from public.event_details where event_details.event_id = target.id),
          event_visibility, target.start_date, target.end_date, target.start_time, target.end_time,
          target.is_all_day, target.kind, 'normal', '',
          (select remind_before from public.event_details where event_details.event_id = target.id));
      end if;
      if edit_scope = 'single' then
        if event_kind <> 'event' or event_recurrence is distinct from target.recurrence
          then raise exception 'invalid_event'; end if;
        perform private.validate_event_fields(
          family, event_title, event_category_id, 'private', event_start_date, event_end_date,
          event_start_time, event_end_time, event_is_all_day, event_kind, event_dday_style,
          event_celebrate_message, event_remind_before
        );
        insert into public.event_exceptions values (target.id, occurrence_date, family, false,
          event_start_date, event_end_date, event_start_time, event_end_time, event_is_all_day)
          on conflict on constraint event_exceptions_pkey do update set cancelled = false,
            start_date = excluded.start_date, end_date = excluded.end_date,
            start_time = excluded.start_time, end_time = excluded.end_time, is_all_day = excluded.is_all_day;
        insert into public.event_exception_details values (target.id, occurrence_date, family,
          btrim(event_title), coalesce(event_place,''), coalesce(event_memo,''), event_category_id, event_remind_before)
          on conflict on constraint event_exception_details_pkey do update set title = excluded.title,
            place = excluded.place,
            memo = excluded.memo, category_id = excluded.category_id, remind_before = excluded.remind_before;
        if event_visibility = 'shared' then
          update public.events set recurrence = recurrence where id = target.id;
          perform private.notify_event_change(target.id, family, 'event_updated', btrim(event_title), occurrence_date);
        end if;
        return target.id;
      end if;
      -- The selected override must not hide the newly saved series values.
      delete from public.event_exceptions
        where event_exceptions.event_id = target.id and original_date = occurrence_date;
      split := occurrence_date <> target.start_date;
      if split then
        update public.events set recurrence_until = occurrence_date - 1 where id = target.id;
        write_id := null;
      elsif target.recurrence_until < event_start_date then
        -- Clear an old bound only when it would reject the new start date.
        update public.events set recurrence = null, recurrence_until = null where id = target.id;
      end if;
    elsif occurrence_date is not null then raise exception 'invalid_event';
    end if;
  elsif occurrence_date is not null then raise exception 'invalid_event';
  end if;
  saved_id := private.save_event_base(write_id, event_title, event_place, event_memo,
    event_category_id, event_visibility, event_start_date, event_end_date, event_start_time,
    event_end_time, event_is_all_day, event_kind, event_dday_style,
    event_celebrate_message, event_remind_before,
    case when target.recurrence is not null or event_recurrence is not null then event_start_date end);
  update public.events set recurrence = event_recurrence,
    recurrence_until = case when event_recurrence is null then null else target.recurrence_until end
    where id = saved_id and (recurrence, recurrence_until) is distinct from
      (event_recurrence, case when event_recurrence is null then null else target.recurrence_until end);
  if split then
    update public.events set owner_id = target.owner_id where id = saved_id;
    -- Preserve explicit future exceptions at their original dates; only matching rule dates are expanded.
    update public.event_exceptions set event_id = saved_id
      where event_exceptions.event_id = target.id and original_date > occurrence_date;
  end if;
  return saved_id;
end;
$$;
commit;
