-- 쓰기 긴급 차단. 기존 OAuth 읽기 연결과 앱 RPC는 유지합니다.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';
update mcp_oauth_private.write_domains set enabled = false;
revoke execute on function public.mcp_write_confirmation(uuid,text,text) from authenticated;
revoke execute on function mcp_oauth_private.grant_writes(text,text[]),
  mcp_oauth_private.find_write_targets(text,uuid,text,text,text,text),
  mcp_oauth_private.request_write(text,uuid,text,text,text,uuid,jsonb) from kimjipsa_mcp_oauth;
delete from mcp_oauth_private.write_grants;
update mcp_oauth_private.write_proposals
set status = case when status = 'pending' then 'expired' else status end,
  command = null, snapshot = null;
commit;
