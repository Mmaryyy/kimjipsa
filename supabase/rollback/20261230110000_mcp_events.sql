-- Deploy the previous OAuth code first. Saved calendar events are preserved.
begin;
set local lock_timeout = '3s';
drop function mcp_oauth_private.change_event(text,uuid,jsonb,uuid,boolean);
drop function mcp_oauth_private.list_events(text,uuid,date,date);
drop table mcp_oauth_private.event_confirmations;
alter table mcp_oauth_private.connections drop column event_access;
drop policy mcp_read_events on public.events;
drop policy mcp_read_details on public.event_details;
drop policy mcp_read_exceptions on public.event_exceptions;
drop policy mcp_read_exception_details on public.event_exception_details;
drop policy mcp_read_categories on public.event_categories;
revoke select (id, family_id, owner_id, visibility, start_date, end_date, start_time, end_time,
  is_all_day, kind, recurrence, recurrence_until) on public.events from kimjipsa_mcp_reader;
revoke select (event_id, family_id, title, category_id) on public.event_details from kimjipsa_mcp_reader;
revoke select (event_id, family_id, original_date, cancelled, start_date, end_date, start_time,
  end_time, is_all_day) on public.event_exceptions from kimjipsa_mcp_reader;
revoke select (event_id, family_id, original_date, title, category_id)
  on public.event_exception_details from kimjipsa_mcp_reader;
revoke select (id, family_id, color) on public.event_categories from kimjipsa_mcp_reader;
grant kimjipsa_mcp_reader to current_user with inherit true, set true;
revoke execute on function mcp_oauth_private.reader(text, uuid, integer) from current_user;
revoke kimjipsa_mcp_reader from current_user;
commit;
