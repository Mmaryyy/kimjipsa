-- ADR-0024 RT2 replaces calendar row changes with broadcast signals.
begin;

drop trigger notify_todo_changes on public.todos;
drop function private.notify_todo_changes();
alter publication supabase_realtime drop table public.events, public.todo_changes;
drop table public.todo_changes;

commit;
