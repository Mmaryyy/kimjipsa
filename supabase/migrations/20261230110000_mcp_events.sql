-- CAL-01/02/04/14, BOT-07/10. Only OAuth connections can access calendar tools.
begin;
set local lock_timeout = '3s';

alter table mcp_oauth_private.connections add column event_access text not null default 'none'
  check (event_access in ('none','read','write'));
grant insert (event_access) on mcp_oauth_private.connections to kimjipsa_mcp_oauth;

-- One-use state is bound to a grant, the exact command and the event revision.
-- No event text or access token is stored here.
create table mcp_oauth_private.event_confirmations (
  id uuid primary key default gen_random_uuid(),
  grant_id text not null references mcp_oauth_private.connections(id) on delete cascade,
  fingerprint bytea not null,
  expires_at timestamptz not null default clock_timestamp() + interval '5 minutes'
);
create index on mcp_oauth_private.event_confirmations(expires_at);
revoke all on mcp_oauth_private.event_confirmations from public, anon, authenticated, kimjipsa_mcp_oauth;

grant kimjipsa_mcp_reader to current_user with inherit true, set true;
grant create on schema mcp_oauth_private to kimjipsa_mcp_reader;
grant select (id, family_id, owner_id, visibility, start_date, end_date, start_time, end_time,
  is_all_day, kind, recurrence, recurrence_until) on public.events to kimjipsa_mcp_reader;
grant select (event_id, family_id, title, category_id) on public.event_details to kimjipsa_mcp_reader;
grant select (event_id, family_id, original_date, cancelled, start_date, end_date, start_time,
  end_time, is_all_day) on public.event_exceptions to kimjipsa_mcp_reader;
grant select (event_id, family_id, original_date, title, category_id)
  on public.event_exception_details to kimjipsa_mcp_reader;
grant select (id, family_id, color) on public.event_categories to kimjipsa_mcp_reader;

-- As with the other MCP tools, the NOLOGIN reader has no auth.uid().
create policy mcp_read_events on public.events for select to kimjipsa_mcp_reader using (true);
create policy mcp_read_details on public.event_details for select to kimjipsa_mcp_reader using (true);
create policy mcp_read_exceptions on public.event_exceptions for select to kimjipsa_mcp_reader using (true);
create policy mcp_read_exception_details on public.event_exception_details for select to kimjipsa_mcp_reader using (true);
create policy mcp_read_categories on public.event_categories for select to kimjipsa_mcp_reader using (true);

set local role kimjipsa_mcp_reader;
create function mcp_oauth_private.list_events(grant_id text, actor uuid, first_day date, last_day date)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
begin
  if first_day is null or last_day is null or first_day < date '0001-01-01'
    or last_day > date '9999-12-31' or last_day - first_day not between 0 and 61 then
    return '{"status":"invalid"}';
  end if;
  -- Charge one lookup. The app applies the item limit after expanding and sorting occurrences.
  select * into strict r from mcp_oauth_private.reader(grant_id, actor, 1);
  if r.status <> 'ok' then return jsonb_build_object('status', r.status); end if;
  if not exists (select from mcp_oauth_private.connections c where c.id = grant_id and c.event_access in ('read','write')) then
    return '{"status":"consent_required"}';
  end if;
  return (
    with visible as materialized (
      select e.id, e.owner_id, e.visibility, e.start_date, e.end_date, e.start_time, e.end_time,
        e.is_all_day, e.kind, e.recurrence, e.recurrence_until,
        jsonb_build_object('title', left(d.title, 8192), 'category_id', d.category_id) as event_details
      from public.events e join public.event_details d on d.event_id = e.id and d.family_id = e.family_id
      where e.family_id = r.family_id and (e.visibility = 'shared' or e.owner_id = r.user_id)
        and ((e.start_date <= last_day and (e.end_date >= first_day or e.kind = 'dday'
          or (e.recurrence is not null and (e.recurrence_until is null
            or e.recurrence_until >= first_day - (e.end_date - e.start_date)))))
          or exists (select from public.event_exceptions x where x.event_id = e.id
            and x.family_id = e.family_id and not x.cancelled and x.start_date <= last_day and x.end_date >= first_day))
    ), overrides as (
      select x.event_id, x.original_date, x.cancelled, x.start_date, x.end_date, x.start_time, x.end_time,
        x.is_all_day, case when not x.cancelled and d.event_id is not null then
          jsonb_build_object('title', left(d.title, 8192), 'category_id', d.category_id) end as event_details
      from visible e join public.event_exceptions x on x.event_id = e.id and x.family_id = r.family_id
      left join public.event_exception_details d on d.event_id = x.event_id
        and d.family_id = x.family_id and d.original_date = x.original_date
      where x.original_date between first_day - (e.end_date - e.start_date) and last_day
        or (x.start_date <= last_day and x.end_date >= first_day)
    )
    select jsonb_build_object('status','ok',
      'records', coalesce((select jsonb_agg(v) from visible v), '[]'),
      'exceptions', coalesce((select jsonb_agg(x) from overrides x), '[]'),
      'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'color', c.color))
        from public.event_categories c where c.family_id = r.family_id), '[]'))
  );
end;
$$;
revoke all on function mcp_oauth_private.list_events(text, uuid, date, date) from public, anon, authenticated;
grant execute on function mcp_oauth_private.list_events(text, uuid, date, date) to kimjipsa_mcp_oauth;
reset role;
revoke create on schema mcp_oauth_private from kimjipsa_mcp_reader;
-- The event change function's owner also uses the existing, locked membership and quota check.
grant execute on function mcp_oauth_private.reader(text, uuid, integer) to current_user;
revoke kimjipsa_mcp_reader from current_user;

-- Only this entry point may submit a confirmed change. Neither MCP role receives
-- table write privileges, the ability to assume an app user, or access to save_event.
create function mcp_oauth_private.change_event(
  p_grant text, actor uuid, command jsonb, confirmation uuid, approved boolean
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  target public.events;
  details public.event_details;
  replacement public.event_exceptions;
  category text;
  original date := (command->>'occurrence_date')::date;
  edit_scope text := command->>'scope';
  event_id uuid := (command->>'id')::uuid;
  previous_title text;
  previous_date date;
  previous_visibility text;
  previous_recurrence text;
  previous_sub text := current_setting('request.jwt.claim.sub', true);
  signature bytea;
  pending mcp_oauth_private.event_confirmations;
  saved uuid;
begin
  select * into strict r from mcp_oauth_private.reader(p_grant, actor, 1);
  if r.status <> 'ok' then return jsonb_build_object('status', r.status); end if;
  if not exists (select from mcp_oauth_private.connections c where c.id = p_grant and c.event_access = 'write') then
    return '{"status":"consent_required"}';
  end if;
  delete from mcp_oauth_private.event_confirmations where expires_at <= clock_timestamp();
  if confirmation is not null then
    delete from mcp_oauth_private.event_confirmations c where c.grant_id = p_grant
      and c.id = confirmation and c.expires_at > clock_timestamp() returning * into pending;
    if not found then return '{"status":"conflict"}'; end if;
    if approved is not true then return '{"status":"cancelled"}'; end if;
  elsif approved is not null then
    return '{"status":"invalid"}';
  end if;
  if jsonb_typeof(command) is distinct from 'object' or octet_length(command::text) > 16384
    or (command - array['id','occurrence_date','scope','category','title','start_date','end_date',
      'start_time','end_time','all_day','place','memo','visibility','recurrence','remind_before']) <> '{}'
    or command - array['id','occurrence_date','scope'] = '{}' then
    return '{"status":"invalid"}';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(r.family_id::text,3));
  -- Pin the actor to this connection's family until the app RPC finishes.
  perform from public.memberships m where m.user_id = actor and m.family_id = r.family_id for share;
  if not found then return '{"status":"denied"}'; end if;
  if event_id is null then
    if original is not null or edit_scope is not null then return '{"status":"invalid"}'; end if;
    target.kind := 'event';
    target.visibility := 'shared';
    target.owner_id := actor;
    target.is_all_day := command->>'start_time' is null and command->>'end_time' is null;
    details.dday_style := 'normal';
    details.celebrate_message := '';
    details.remind_before := 30;
  else
    select e.* into target from public.events e where e.id = event_id and e.family_id = r.family_id
      and (e.visibility = 'shared' or e.owner_id = actor) for update;
    if not found then return '{"status":"denied"}'; end if;
    select d.* into strict details from public.event_details d where d.event_id = target.id and d.family_id = r.family_id;
    previous_visibility := target.visibility;
    previous_recurrence := target.recurrence;
    if target.recurrence is not null then
      if original is null or edit_scope is null or edit_scope not in ('single','following')
        or not private.is_event_occurrence(target, original) then return '{"status":"invalid"}'; end if;
      select x.* into replacement from public.event_exceptions x where x.event_id = target.id
        and x.family_id = r.family_id and x.original_date = original;
      if found then
        if replacement.cancelled then return '{"status":"conflict"}'; end if;
        target.start_date := replacement.start_date;
        target.end_date := replacement.end_date;
        target.start_time := replacement.start_time;
        target.end_time := replacement.end_time;
        target.is_all_day := replacement.is_all_day;
        select d.title, d.place, d.memo, d.category_id, d.remind_before
          into strict details.title, details.place, details.memo, details.category_id, details.remind_before
          from public.event_exception_details d where d.event_id = target.id and d.family_id = r.family_id
            and d.original_date = original;
      else
        target.end_date := original + (target.end_date - target.start_date);
        target.start_date := original;
      end if;
    elsif original is not null or edit_scope is not null then
      return '{"status":"invalid"}';
    end if;
    previous_title := details.title;
    previous_date := target.start_date;
  end if;

  if command ? 'category' or event_id is null then
    select c.id into details.category_id from public.event_categories c where c.family_id = r.family_id
      and (not command ? 'category' or c.name = command->>'category')
      order by c.sort_order, c.name, c.id limit 1;
  end if;
  select c.name into category from public.event_categories c where c.family_id = r.family_id and c.id = details.category_id;
  if not found then return '{"status":"category_not_found"}'; end if;
  if command ? 'title' then details.title := btrim(command->>'title'); end if;
  if command ? 'place' then details.place := command->>'place'; end if;
  if command ? 'memo' then details.memo := command->>'memo'; end if;
  if command ? 'remind_before' then details.remind_before := (command->>'remind_before')::integer; end if;
  if command ? 'visibility' then target.visibility := command->>'visibility'; end if;
  if command ? 'recurrence' then target.recurrence := command->>'recurrence'; end if;
  if target.visibility = 'private' and target.owner_id is distinct from actor then return '{"status":"denied"}'; end if;
  if (target.recurrence is not null and (target.kind <> 'event' or target.recurrence not in ('daily','weekly','monthly','yearly')))
    or (edit_scope = 'single' and target.recurrence is distinct from previous_recurrence) then
    return '{"status":"invalid"}';
  end if;
  if command ? 'start_date' then
    target.end_date := (command->>'start_date')::date + coalesce(target.end_date - target.start_date, 0);
    target.start_date := (command->>'start_date')::date;
  end if;
  if command ? 'end_date' then target.end_date := (command->>'end_date')::date; end if;
  if command ? 'all_day' then
    target.is_all_day := (command->>'all_day')::boolean;
    if target.is_all_day then target.start_time := null; target.end_time := null; end if;
  elsif command->>'start_time' is not null or command->>'end_time' is not null then
    target.is_all_day := false;
  end if;
  if command ? 'start_time' then target.start_time := (command->>'start_time')::time; end if;
  if command ? 'end_time' then target.end_time := (command->>'end_time')::time; end if;
  if target.start_date < date '0001-01-01' or target.end_date > date '9999-12-31'
    or (edit_scope = 'following' and target.recurrence is not null and target.recurrence_until < target.start_date) then
    return '{"status":"invalid"}';
  end if;
  -- Validate the merged preview without writing a temporary event. Some deployed
  -- save_event versions perform these checks inline rather than via a helper.
  if nullif(btrim(details.title), '') is null
    or target.visibility is null or target.visibility not in ('shared','private')
    or target.start_date is null or target.end_date is null or target.end_date < target.start_date
    or target.is_all_day is null
    or (target.is_all_day and (target.start_time is not null or target.end_time is not null))
    or (target.start_date = target.end_date and target.end_time <= target.start_time)
    or (target.kind = 'dday' and (target.start_date <> target.end_date or not target.is_all_day))
    or details.remind_before not in (10, 30, 60, 1440) then
    return '{"status":"invalid"}';
  end if;

  signature := sha256(convert_to(jsonb_build_array(command, details.category_id, category,
    case when event_id is not null then private.agent_event_revision(event_id) end)::text, 'UTF8'));
  if confirmation is null then
    insert into mcp_oauth_private.event_confirmations(grant_id, fingerprint)
      values (p_grant, signature) returning * into pending;
    return jsonb_build_object('status','pending','confirmation',pending.id,
      'title',details.title,'previous_title',previous_title,'previous_date',previous_date,
      'start_date',target.start_date,'end_date',target.end_date,'all_day',target.is_all_day,
      'start_time',to_char(target.start_time,'HH24:MI'),'end_time',to_char(target.end_time,'HH24:MI'),
      'visibility',target.visibility,'category',category,'recurrence',target.recurrence,
      'kind',target.kind,'made_shared',coalesce(previous_visibility='private' and target.visibility='shared',false),
      'series_visibility',previous_recurrence is not null and previous_visibility <> target.visibility,
      'remind_before',details.remind_before);
  end if;
  if pending.fingerprint is distinct from signature or pending.expires_at <= clock_timestamp() then
    return '{"status":"conflict"}';
  end if;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  saved := public.save_event(event_id, details.title, details.place, details.memo, details.category_id,
    target.visibility, target.start_date, target.end_date, target.start_time, target.end_time,
    target.is_all_day, target.kind, details.dday_style, details.celebrate_message, details.remind_before,
    target.recurrence, original, edit_scope);
  perform set_config('request.jwt.claim.sub',coalesce(previous_sub,''),true);
  return jsonb_build_object('status','saved','id',saved,'occurrence_date',
    case when edit_scope='single' then original when target.recurrence is not null then target.start_date end);
end;
$$;
revoke all on function mcp_oauth_private.change_event(text,uuid,jsonb,uuid,boolean) from public, anon, authenticated;
grant execute on function mcp_oauth_private.change_event(text,uuid,jsonb,uuid,boolean) to kimjipsa_mcp_oauth;

commit;
