-- SELECT only. No pg_net routines or sequence operations are performed.
-- The dedicated login does not exist after a rolled-back rehearsal.
with
oauth_role as (
  select oid, rolinherit from pg_catalog.pg_roles
  where rolname = 'kimjipsa_mcp_oauth'
),
net_schema as (
  select oid, nspowner, nspacl from pg_catalog.pg_namespace where nspname = 'net'
),
objects as (
  select c.oid, c.relname::text as name, c.relkind::text as kind, c.relowner as owner,
    c.relacl as acl
  from pg_catalog.pg_class c join net_schema n on n.oid = c.relnamespace
  where c.relname in ('_http_response', 'http_request_queue', 'http_request_queue_id_seq')
  union all
  select p.oid, p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')',
    case when p.prosecdef then 'security definer' else 'security invoker' end, p.proowner, p.proacl
  from pg_catalog.pg_proc p join net_schema n on n.oid = p.pronamespace
  where left(p.proname::text, 5) = 'http_'
),
effective as (
  select o.name, o.kind,
    array(select distinct a.privilege_type
      from pg_catalog.aclexplode(coalesce(o.acl, pg_catalog.acldefault(
        (case when o.kind = 'S' then 's' when o.kind = 'r' then 'r' else 'f' end)::"char", o.owner
      ))) a where a.grantee = 0 order by a.privilege_type) as public_object_acl,
    case when o.kind = 'S' then array(select privilege
      from unnest(array['USAGE','SELECT','UPDATE']) p(privilege)
      where pg_catalog.has_sequence_privilege(r.oid, o.oid, privilege))
    when o.kind = 'r' then array(select privilege
      from unnest(array['SELECT','INSERT','UPDATE','REFERENCES','DELETE','TRUNCATE','TRIGGER']) p(privilege)
      where case when privilege in ('SELECT','INSERT','UPDATE','REFERENCES') then
        pg_catalog.has_any_column_privilege(r.oid, o.oid, privilege)
        else pg_catalog.has_table_privilege(r.oid, o.oid, privilege) end)
    else array(select 'EXECUTE'::text where pg_catalog.has_function_privilege(r.oid, o.oid, 'EXECUTE'))
    end as effective_acl_if_role_exists,
    array(select distinct a.privilege_type
      from pg_catalog.pg_attribute col
      cross join lateral pg_catalog.aclexplode(col.attacl) a
      where o.kind = 'r' and col.attrelid = o.oid and a.grantee = 0
      order by a.privilege_type) as public_column_acl
  from objects o left join oauth_role r on true
),
context as (
  select (select extversion from pg_catalog.pg_extension where extname = 'pg_net') as pg_net_version,
    r.oid is not null as oauth_role_exists, r.rolinherit as oauth_inherits_by_default,
    n.oid is not null as net_schema_exists,
    case when n.oid is not null then array(select distinct a.privilege_type
      from pg_catalog.aclexplode(coalesce(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) a
      where a.grantee = 0 order by a.privilege_type) end as public_schema_acl,
    pg_catalog.has_schema_privilege(r.oid, n.oid, 'USAGE') as oauth_schema_usage,
    pg_catalog.has_schema_privilege(r.oid, n.oid, 'CREATE') as oauth_schema_create,
    case when r.oid is not null then array(select m.rolname::text from pg_catalog.pg_roles m
      where m.oid <> r.oid and pg_catalog.pg_has_role(r.oid, m.oid, 'MEMBER')
      order by m.rolname) end as oauth_member_roles
  from (values (1)) anchor(x) left join oauth_role r on true left join net_schema n on true
)
select c.*, e.name as object_name, e.kind as object_kind, e.public_object_acl, e.public_column_acl,
  case when c.oauth_role_exists then e.effective_acl_if_role_exists end as oauth_effective_object_acl,
  case when c.oauth_role_exists and e.name is not null then
    c.oauth_schema_usage and cardinality(e.effective_acl_if_role_exists) > 0 end as oauth_named_access,
  case when c.oauth_role_exists and e.kind = 'S' then
    cardinality(e.effective_acl_if_role_exists) > 0 end as oauth_sequence_oid_access
from context c left join effective e on true
order by e.name;
