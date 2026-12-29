do $mcp_oauth_apply$
begin
  perform set_config('lock_timeout', '3s', true);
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
end;
$mcp_oauth_apply$;
