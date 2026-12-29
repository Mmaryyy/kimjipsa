begin;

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

commit;
