-- 운영 SQL Editor에서 앱을 사용하지 않는 시간에 전체 DO 한 문장으로 실행한다.
-- 두 null을 실제 두 계정의 UUID로 바꾸고 각 계정에 개인 할 일이 하나 이상 있는지 앱에서 확인한다.
-- 활성 이벤트 트리거의 실제 함수 정의를 검토한 후에만 플래그를 켠다.
-- 세션 단위 statement_timeout은 DO 시작 전에 같은 연결에 적용되어야 한다.
-- 기존 앱 데이터와 키는 출력하지 않는다. 마지막 REHEARSAL_OK 오류를 확인한다.
do $mcp_oauth_rehearsal$
declare
  first_user uuid := null;
  second_user uuid := null;
  event_triggers_reviewed boolean := false;
  ddl_role name := current_user;
  home uuid;
  actor uuid;
  other_user uuid;
  grant_key text;
  expected_todos jsonb;
  expected_shopping jsonb;
  actual jsonb;
  outsider_cursor uuid;
begin
  perform set_config('lock_timeout', '3s', true);
  if ddl_role is distinct from session_user then
    raise exception 'REHEARSAL_START_ROLE_MISMATCH';
  end if;
  if to_regnamespace('mcp_oauth_private') is not null
    or exists (select 1 from pg_roles where rolname = 'kimjipsa_mcp_oauth') then
    raise exception 'REHEARSAL_PREEXISTING_OAUTH';
  end if;
  if to_regprocedure('public.mcp_list_todos(text,integer,uuid)') is null
    or to_regprocedure('public.mcp_list_shopping_items(text,integer,uuid)') is null then
    raise exception 'REHEARSAL_LEGACY_REQUIRED';
  end if;
  if exists (
    select 1 from pg_event_trigger e
    join pg_proc p on p.oid = e.evtfoid
    join pg_namespace n on n.oid = p.pronamespace
    where e.evtenabled <> 'D' and (
      not event_triggers_reviewed or not exists (
        select 1 from (values
          ('issue_graphql_placeholder', 'set_graphql_placeholder', 'sql_drop', array['DROP EXTENSION']),
          ('issue_pg_cron_access', 'grant_pg_cron_access', 'ddl_command_end', array['CREATE EXTENSION']),
          ('issue_pg_graphql_access', 'grant_pg_graphql_access', 'ddl_command_end', array['CREATE EXTENSION']),
          ('issue_pg_net_access', 'grant_pg_net_access', 'ddl_command_end', array['CREATE EXTENSION']),
          ('pgrst_ddl_watch', 'pgrst_ddl_watch', 'ddl_command_end', null::text[]),
          ('pgrst_drop_watch', 'pgrst_drop_watch', 'sql_drop', null::text[])
        ) as allowed(trigger_name, function_name, event_name, tags)
        where e.evtname::text = allowed.trigger_name and p.proname::text = allowed.function_name
          and n.nspname = 'extensions' and p.pronargs = 0 and e.evtevent::text = allowed.event_name
          and e.evttags is not distinct from allowed.tags
      )
    )
  ) then
    raise exception 'REHEARSAL_REVIEW_ENABLED_EVENT_TRIGGERS';
  end if;
  select family_id into home from public.memberships where user_id = first_user;
  if home is null or first_user is not distinct from second_user or not exists (
    select 1 from public.memberships where user_id = second_user and family_id = home
  ) then
    raise exception 'REHEARSAL_FIXTURE_MEMBERS_REQUIRED';
  end if;

-- APPLY BODY START

create role kimjipsa_mcp_oauth login password null noinherit nobypassrls;
create schema mcp_oauth_private;
revoke all on schema mcp_oauth_private from public, anon, authenticated;
grant usage on schema mcp_oauth_private to kimjipsa_mcp_oauth, kimjipsa_mcp_reader;

create table mcp_oauth_private.allowed_users (
  user_id uuid primary key references public.users(id) on delete cascade
);
create table mcp_oauth_private.connections (
  id text primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  client_id text not null,
  approved_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '2160 hours'),
  revoked_at timestamptz,
  window_started_at timestamptz not null default '-infinity',
  requests integer not null default 0,
  check (expires_at <= approved_at + interval '2160 hours')
);
create index on mcp_oauth_private.connections (user_id);

create function mcp_oauth_private.keep_revocation()
returns trigger language plpgsql set search_path = '' as $revocation$
begin
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception using errcode = 'KJ003', message = 'MCP OAuth revocation is immutable';
  end if;
  return new;
end;
$revocation$;
revoke all on function mcp_oauth_private.keep_revocation() from public, anon, authenticated;
create trigger keep_revocation before update of revoked_at on mcp_oauth_private.connections
for each row execute function mcp_oauth_private.keep_revocation();

create table mcp_oauth_private.artifacts (
  model text not null,
  id text not null,
  data bytea not null,
  grant_id text,
  uid text,
  expires_at timestamptz not null,
  consumed_at integer,
  primary key (model, id)
);
create index on mcp_oauth_private.artifacts (grant_id);
create index on mcp_oauth_private.artifacts (model, uid) where uid is not null;
create index on mcp_oauth_private.artifacts (expires_at);
create table mcp_oauth_private.request_limits (
  kind text primary key,
  window_started_at timestamptz not null,
  requests integer not null
);

revoke all on all tables in schema mcp_oauth_private from public, anon, authenticated;
grant select on mcp_oauth_private.allowed_users to kimjipsa_mcp_oauth, kimjipsa_mcp_reader;
grant select on mcp_oauth_private.connections to kimjipsa_mcp_oauth, kimjipsa_mcp_reader;
grant insert (id, user_id, family_id, client_id), update (revoked_at)
  on mcp_oauth_private.connections to kimjipsa_mcp_oauth;
grant update (window_started_at, requests) on mcp_oauth_private.connections to kimjipsa_mcp_reader;
grant select, insert, update, delete on mcp_oauth_private.artifacts to kimjipsa_mcp_oauth;
grant select, insert, update on mcp_oauth_private.request_limits to kimjipsa_mcp_oauth;

grant kimjipsa_mcp_reader to current_user;
grant create on schema mcp_oauth_private to kimjipsa_mcp_reader;
set local role kimjipsa_mcp_reader;

create function mcp_oauth_private.reader(grant_id text, actor uuid, page_size integer)
returns table(status text, user_id uuid, family_id uuid)
language plpgsql volatile set search_path = '' as $reader$
declare
  connection mcp_oauth_private.connections%rowtype;
  current_window timestamptz := date_trunc('minute', statement_timestamp());
begin
  select c.* into connection from mcp_oauth_private.connections c
  where c.id = grant_id and c.user_id = actor and c.revoked_at is null and c.expires_at > clock_timestamp()
    and exists (select 1 from mcp_oauth_private.allowed_users a where a.user_id = actor)
    and exists (select 1 from public.memberships m where m.user_id = actor and m.family_id = c.family_id)
  for update;
  if not found then
    return query select 'denied'::text, null::uuid, null::uuid;
  elsif page_size is null or page_size < 0 or page_size > 50 then
    return query select 'invalid'::text, null::uuid, null::uuid;
  elsif page_size > 0 and connection.window_started_at >= current_window and connection.requests >= 60 then
    return query select 'limited'::text, null::uuid, null::uuid;
  else
    if page_size > 0 then
      update mcp_oauth_private.connections c
      set window_started_at = current_window,
          requests = case when c.window_started_at < current_window then 1 else c.requests + 1 end
      where c.id = grant_id;
    end if;
    return query select 'ok'::text, connection.user_id, connection.family_id;
  end if;
end;
$reader$;

create function mcp_oauth_private.list_todos(grant_id text, actor uuid, page_size integer default 20, after_id uuid default null)
returns jsonb
language sql volatile security definer set search_path = '' as $$
  with reader as materialized (select * from mcp_oauth_private.reader(grant_id, actor, page_size)),
  page as materialized (
    select t.id, t.title, t.due_on, t.visibility, t.completed_at is not null as completed
    from public.todos t cross join reader r
    where r.status = 'ok' and page_size > 0 and t.family_id = r.family_id
      and (t.visibility = 'shared' or t.owner_id = r.user_id)
      and (after_id is null or t.id > after_id or not exists (
        select 1 from public.todos anchor
        where anchor.id = after_id and anchor.family_id = r.family_id and (anchor.visibility = 'shared' or anchor.owner_id = r.user_id)
      ))
    order by t.id limit greatest(0, least(page_size, 50)) + 1
  ),
  visible as (select * from page order by id limit greatest(0, least(page_size, 50)))
  select case when r.status <> 'ok' then jsonb_build_object('status', r.status)
    else jsonb_build_object('status', 'ok',
      'items', coalesce((select jsonb_agg(to_jsonb(v) - 'id' order by v.id) from visible v), '[]'::jsonb),
      'nextCursor', case when (select count(*) from page) > page_size
        then (select id from visible order by id desc limit 1) end)
  end from reader r;
$$;

create function mcp_oauth_private.list_shopping(grant_id text, actor uuid, page_size integer default 20, after_id uuid default null)
returns jsonb
language sql volatile security definer set search_path = '' as $$
  with reader as materialized (select * from mcp_oauth_private.reader(grant_id, actor, page_size)),
  page as materialized (
    select c.id, c.name, c.quantity, u.name as unit, c.is_checked
    from public.cart_items c cross join reader r
    left join public.units u on u.id = c.unit_id and u.family_id = c.family_id
    where r.status = 'ok' and page_size > 0 and c.family_id = r.family_id
      and c.purchased_at is null and (after_id is null or c.id > after_id or not exists (
        select 1 from public.cart_items anchor
        where anchor.id = after_id and anchor.family_id = r.family_id and anchor.purchased_at is null
      ))
    order by c.id limit greatest(0, least(page_size, 50)) + 1
  ),
  visible as (select * from page order by id limit greatest(0, least(page_size, 50)))
  select case when r.status <> 'ok' then jsonb_build_object('status', r.status)
    else jsonb_build_object('status', 'ok',
      'items', coalesce((select jsonb_agg(to_jsonb(v) - 'id' order by v.id) from visible v), '[]'::jsonb),
      'nextCursor', case when (select count(*) from page) > page_size
        then (select id from visible order by id desc limit 1) end)
  end from reader r;
$$;

revoke all on function mcp_oauth_private.reader(text, uuid, integer),
  mcp_oauth_private.list_todos(text, uuid, integer, uuid),
  mcp_oauth_private.list_shopping(text, uuid, integer, uuid)
  from public, anon, authenticated, kimjipsa_mcp_oauth;
grant execute on function mcp_oauth_private.list_todos(text, uuid, integer, uuid),
  mcp_oauth_private.list_shopping(text, uuid, integer, uuid) to kimjipsa_mcp_oauth;
reset role;
revoke create on schema mcp_oauth_private from kimjipsa_mcp_reader;
revoke kimjipsa_mcp_reader from current_user;

-- PUBLIC or inherited privileges must not make existing app data or write RPCs accessible.
declare
  violations text;
begin
  -- Exception predicates below still match each approved object individually.
  with reviewed_extension_members as (
    select e.extname, d.classid, d.objid
    from pg_catalog.pg_depend d
    join pg_catalog.pg_extension e on e.oid = d.refobjid
    where d.refclassid = 'pg_catalog.pg_extension'::regclass
      and d.deptype = 'e' and d.objsubid = 0 and d.refobjsubid = 0
      and ((e.extname = 'pg_net' and e.extversion = '0.20.4') or e.extname = 'pg_cron')
  )
  select string_agg(object_name, ', ' order by object_name) into violations
  from (
    select format('%I', r.rolname) as object_name
    from pg_roles r where r.rolname <> 'kimjipsa_mcp_oauth'
      and pg_has_role('kimjipsa_mcp_oauth', r.oid, 'MEMBER')
    union
    select format('%I', n.nspname) from pg_namespace n
    where n.nspname not in ('pg_catalog', 'information_schema')
      and has_schema_privilege('kimjipsa_mcp_oauth', n.oid, 'CREATE')
    union
    select format('%I.%I', n.nspname, c.relname)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname not in ('pg_catalog', 'information_schema')
      and not (n.nspname = 'mcp_oauth_private'
        and c.relname in ('allowed_users', 'connections', 'artifacts', 'request_limits'))
      and not (
        n.nspname = 'net'
        and ((c.relkind = 'r' and c.relname in ('_http_response', 'http_request_queue'))
          or (c.relkind = 'S' and c.relname = 'http_request_queue_id_seq'))
        and exists (select 1 from reviewed_extension_members e
          where e.extname = 'pg_net'
            and e.classid = 'pg_catalog.pg_class'::regclass and e.objid = c.oid)
      )
      and not (
        n.nspname = 'cron' and c.relkind = 'S' and c.relname in ('jobid_seq', 'runid_seq')
        and exists (select 1 from reviewed_extension_members e
          where e.extname = 'pg_cron'
            and e.classid = 'pg_catalog.pg_class'::regclass and e.objid = c.oid)
      )
      and case when c.relkind in ('r', 'v', 'm', 'p', 'f') then
        has_schema_privilege('kimjipsa_mcp_oauth', n.oid, 'USAGE')
        and (has_any_column_privilege('kimjipsa_mcp_oauth', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
          or has_table_privilege('kimjipsa_mcp_oauth', c.oid, 'DELETE, TRUNCATE, TRIGGER'))
      -- Sequence functions can resolve the sequence by OID without a schema lookup.
      when c.relkind = 'S' then
        has_sequence_privilege('kimjipsa_mcp_oauth', c.oid, 'USAGE, SELECT, UPDATE')
      else false end
    union
    select format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid))
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema')
      and p.oid not in ('mcp_oauth_private.list_todos(text,uuid,integer,uuid)'::regprocedure,
        'mcp_oauth_private.list_shopping(text,uuid,integer,uuid)'::regprocedure)
      and not (
        n.nspname = 'net' and p.prokind = 'f' and not p.prosecdef
        and p.oid in (
          pg_catalog.to_regprocedure('net.http_get(pg_catalog.text,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.int4)'),
          pg_catalog.to_regprocedure('net.http_post(pg_catalog.text,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.int4)'),
          pg_catalog.to_regprocedure('net.http_delete(pg_catalog.text,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.int4,pg_catalog.jsonb)'),
          pg_catalog.to_regprocedure('net.http_collect_response(pg_catalog.int8,pg_catalog.bool)'),
          pg_catalog.to_regprocedure('net._await_response(pg_catalog.int8)'),
          pg_catalog.to_regprocedure('net._encode_url_with_params_array(pg_catalog.text,pg_catalog.text[])'),
          pg_catalog.to_regprocedure('net._http_collect_response(pg_catalog.int8,pg_catalog.bool)'),
          pg_catalog.to_regprocedure('net._urlencode_string(pg_catalog.varchar)'),
          pg_catalog.to_regprocedure('net.check_worker_is_up()'),
          pg_catalog.to_regprocedure('net.wait_until_running()'),
          pg_catalog.to_regprocedure('net.wake()'),
          pg_catalog.to_regprocedure('net.worker_restart()')
        ) is true
        and exists (select 1 from reviewed_extension_members e
          where e.extname = 'pg_net'
            and e.classid = 'pg_catalog.pg_proc'::regclass and e.objid = p.oid)
      )
      -- SECURITY INVOKER routines may still write or enqueue external requests.
      and has_schema_privilege('kimjipsa_mcp_oauth', n.oid, 'USAGE')
      and has_function_privilege('kimjipsa_mcp_oauth', p.oid, 'EXECUTE')
  ) as unexpected;
  if violations is not null then
    raise exception 'MCP_OAUTH_UNEXPECTED_PRIVILEGES' using detail = violations;
  end if;
end;

-- APPLY BODY END

  if current_user is distinct from ddl_role then
    raise exception 'REHEARSAL_DDL_ROLE_MISMATCH';
  end if;

  -- PostgreSQL 16+ gives a non-superuser role creator ADMIN without SET.
  -- Add only SET to the session's own membership after the production audit.
  if not pg_has_role(session_user, 'kimjipsa_mcp_oauth', 'SET') then
    begin
      grant kimjipsa_mcp_oauth to current_user with inherit false, set true;
    exception
      when insufficient_privilege then
        raise exception using errcode = '42501', message = 'REHEARSAL_OAUTH_SET_ROLE_GRANT_DENIED';
    end;
  end if;
  if not pg_has_role(session_user, 'kimjipsa_mcp_oauth', 'SET') then
    raise exception 'REHEARSAL_OAUTH_SET_ROLE_REQUIRED';
  end if;

  insert into mcp_oauth_private.allowed_users values (first_user), (second_user);
  insert into mcp_oauth_private.connections (id, user_id, family_id, client_id)
    values ('rehearsal-first', first_user, home, 'fixture'),
           ('rehearsal-second', second_user, home, 'fixture');
  foreach actor in array array[first_user, second_user] loop
    grant_key := case when actor = first_user then 'rehearsal-first' else 'rehearsal-second' end;
    other_user := case when actor = first_user then second_user else first_user end;
    select id into outsider_cursor from public.todos
      where family_id = home and owner_id = other_user and visibility = 'private' order by id limit 1;
    if outsider_cursor is null then raise exception 'REHEARSAL_PRIVATE_TODO_FIXTURE_REQUIRED'; end if;

    select coalesce(jsonb_agg(to_jsonb(limited) - 'id' order by limited.id), '[]'::jsonb) into expected_todos
    from (select id, title, due_on, visibility, completed_at is not null as completed
          from public.todos where family_id = home and (visibility = 'shared' or owner_id = actor)
          order by id limit 50) limited;
    select coalesce(jsonb_agg(to_jsonb(limited) - 'id' order by limited.id), '[]'::jsonb) into expected_shopping
    from (select c.id, c.name, c.quantity, u.name as unit, c.is_checked
          from public.cart_items c left join public.units u on u.id = c.unit_id and u.family_id = c.family_id
          where c.family_id = home and c.purchased_at is null order by c.id limit 50) limited;
    set local role kimjipsa_mcp_oauth;
    if current_user is distinct from 'kimjipsa_mcp_oauth'::name
      or session_user is distinct from ddl_role then
      raise exception 'REHEARSAL_OAUTH_ROLE_MISMATCH';
    end if;

    actual := mcp_oauth_private.list_todos(grant_key, actor, 50, null);
    if actual->>'status' is distinct from 'ok' or actual->'items' is distinct from expected_todos
      or mcp_oauth_private.list_todos(grant_key, actor, 50, outsider_cursor) is distinct from actual
      or mcp_oauth_private.list_todos(grant_key, other_user, 50, null)->>'status' is distinct from 'denied' then
      raise exception 'REHEARSAL_TODO_SCOPE_MISMATCH';
    end if;

    actual := mcp_oauth_private.list_shopping(grant_key, actor, 50, null);
    if actual->>'status' is distinct from 'ok' or actual->'items' is distinct from expected_shopping then
      raise exception 'REHEARSAL_CART_SCOPE_MISMATCH';
    end if;
    update mcp_oauth_private.connections set revoked_at = now() where id = grant_key;
    begin
      update mcp_oauth_private.connections set revoked_at = null where id = grant_key;
      raise exception 'REHEARSAL_REVOCATION_NOT_IMMUTABLE';
    exception
      when sqlstate 'KJ003' then null;
    end;
    if mcp_oauth_private.list_todos(grant_key, actor, 0, null)->>'status' is distinct from 'denied' then
      raise exception 'REHEARSAL_REVOKE_MISMATCH';
    end if;

    set local role none;
    if current_user is distinct from ddl_role then
      raise exception 'REHEARSAL_DDL_ROLE_RESTORE_FAILED';
    end if;
  end loop;

  if has_function_privilege('anon', 'mcp_oauth_private.list_todos(text,uuid,integer,uuid)', 'execute')
    or has_function_privilege('authenticated', 'mcp_oauth_private.list_shopping(text,uuid,integer,uuid)', 'execute')
    or not has_function_privilege('kimjipsa_mcp_oauth', 'mcp_oauth_private.list_todos(text,uuid,integer,uuid)', 'execute')
    or has_function_privilege('kimjipsa_mcp_oauth', 'mcp_oauth_private.reader(text,uuid,integer)', 'execute')
    or not has_function_privilege('anon', 'public.mcp_list_todos(text,integer,uuid)', 'execute') then
    raise exception 'REHEARSAL_EXECUTE_MISMATCH';
  end if;

-- ROLLBACK BODY START

-- Disable OAuth and disconnect its DB clients before running this rollback.
drop function mcp_oauth_private.list_todos(text, uuid, integer, uuid);
drop function mcp_oauth_private.list_shopping(text, uuid, integer, uuid);
drop function mcp_oauth_private.reader(text, uuid, integer);
drop trigger keep_revocation on mcp_oauth_private.connections;
drop function mcp_oauth_private.keep_revocation();
drop table mcp_oauth_private.artifacts, mcp_oauth_private.connections,
  mcp_oauth_private.allowed_users, mcp_oauth_private.request_limits;
drop schema mcp_oauth_private;
drop role kimjipsa_mcp_oauth;

-- ROLLBACK BODY END

  if to_regnamespace('mcp_oauth_private') is not null
    or exists (select 1 from pg_roles where rolname = 'kimjipsa_mcp_oauth')
    or to_regprocedure('public.mcp_list_todos(text,integer,uuid)') is null
    or to_regprocedure('public.mcp_list_shopping_items(text,integer,uuid)') is null then
    raise exception 'REHEARSAL_ROLLBACK_MISMATCH';
  end if;
  raise exception 'REHEARSAL_OK';
end;
$mcp_oauth_rehearsal$;
