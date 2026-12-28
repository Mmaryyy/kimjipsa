BEGIN;

-- PRJ-06: stage only Storage copies. Publish task, choice and candidates together.
create table private.project_list_transfers (
  id uuid primary key,
  family_id uuid not null,
  project_id uuid not null,
  actor uuid not null references public.users(id) on delete cascade,
  request jsonb not null,
  columns jsonb not null,
  items jsonb not null,
  photos jsonb not null,
  choice_id uuid,
  created_at timestamptz not null default now(),
  foreign key (project_id,family_id) references public.projects(id,family_id) on delete cascade
);
revoke all on private.project_list_transfers from public,anon,authenticated;

create function private.queue_project_transfer_deletion() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.choice_id is null then
    insert into private.agent_file_deletions(path)
    select 'project-photos:' || paths.path
    from jsonb_to_recordset(old.photos) as photo(destination text, thumbnail text)
    cross join lateral (values(photo.destination),(photo.thumbnail)) paths(path)
    on conflict do nothing;
  end if;
  return old;
end $$;
create trigger queue_project_transfer_deletion before delete on private.project_list_transfers
for each row execute function private.queue_project_transfer_deletion();

create function private.can_upload_project_transfer(object_path text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  perform 1 from private.project_list_transfers t
  where t.family_id=private.current_family_id() and t.actor=auth.uid() and t.choice_id is null
    and exists(select from jsonb_to_recordset(t.photos) as photo(destination text,thumbnail text)
      where object_path in (photo.destination,photo.thumbnail))
  for key share of t;
  return found;
end $$;
revoke all on function private.can_upload_project_transfer(text) from public,anon;
grant execute on function private.can_upload_project_transfer(text) to authenticated;
create policy project_transfer_photo_upload on storage.objects for insert to authenticated
with check (bucket_id='project-photos' and private.can_upload_project_transfer(name));

create function public.transfer_project_list(payload jsonb, operation text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  family uuid := private.current_family_id();
  parent uuid := (payload->>'projectId')::uuid;
  source_id uuid := (payload->>'listId')::uuid;
  transfer uuid := (payload->>'transferId')::uuid;
  request_item jsonb := payload->'item';
  source_list public.project_lists;
  staged private.project_list_transfers;
  task_id uuid;
  new_choice uuid;
  destination_list uuid;
begin
  if actor is null then raise exception 'unauthorized'; end if;
  if family is null then raise exception 'family_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(family::text,8));
  if not exists(select from public.projects p join public.memberships m on m.family_id=p.family_id
    where p.id=parent and p.family_id=family and m.user_id=actor
      and array['lists','decisions'] <@ p.modules) then raise exception 'project_not_found'; end if;
  delete from private.project_list_transfers t
  where t.family_id=family and t.choice_id is null and t.created_at < now() - interval '1 day';
  select * into staged from private.project_list_transfers t where t.id=transfer for update;
  if found then
    if (staged.actor,staged.family_id,staged.project_id,staged.request) is distinct from (actor,family,parent,payload)
      then raise exception 'state_conflict'; end if;
    if staged.choice_id is not null then return jsonb_build_object('id',staged.choice_id); end if;
  elsif operation='prepare' then
    select l.* into source_list from public.project_lists l
    where (l.id,l.project_id,l.family_id)=(source_id,parent,family) and l.kind='candidates'
      and not exists(select from public.project_decisions d where d.candidate_list_id=l.id);
    if not found then raise exception 'project_not_found'; end if;
    if jsonb_typeof(payload->'itemIds') is distinct from 'array'
      or jsonb_array_length(payload->'itemIds')=0 then raise exception 'invalid_project'; end if;
    with copies as materialized (
      select i.*, gen_random_uuid() as new_id
      from public.project_list_items i
      where i.list_id=source_id and i.family_id=family and (payload->'itemIds') ? i.id::text
    ), photos as materialized (
      select p.*, c.new_id as candidate, gen_random_uuid() as new_id
      from public.project_photos p join copies c on c.id=p.item_id and c.family_id=p.family_id
      where p.is_ready
    )
    insert into private.project_list_transfers
    values (transfer,family,parent,actor,payload,source_list.columns,
      coalesce((select jsonb_agg(jsonb_build_object('id',c.new_id,'title',c.title,'price',c.price,
        'links',c.links,'values',c.values,'memo',c.memo,'sort_order',c.sort_order)) from copies c),'[]'),
      coalesce((select jsonb_agg(jsonb_build_object('id',p.new_id,'candidate',p.candidate,
        'original',p.storage_path,'thumb',p.thumb_path,'sort_order',p.sort_order,
        'destination',family || '/' || p.candidate || '/' || p.new_id || '.jpg',
        'thumbnail',family || '/' || p.candidate || '/' || p.new_id || '-thumb.jpg')) from photos p),'[]'),
      null,now())
    returning * into staged;
    if jsonb_array_length(staged.items)<>jsonb_array_length(payload->'itemIds') then raise exception 'invalid_project'; end if;
  else
    raise exception 'state_conflict';
  end if;

  if operation='prepare' then return jsonb_build_object('photos',staged.photos); end if;
  if operation='cancel' then
    delete from private.project_list_transfers where id=transfer;
    return '{}'::jsonb;
  end if;
  if operation is distinct from 'finish' then raise exception 'invalid_project'; end if;
  if exists(select from jsonb_to_recordset(staged.photos) as p(destination text,thumbnail text)
    where (select count(*) from storage.objects
      where bucket_id='project-photos' and name in (p.destination,p.thumbnail))<>2)
    then raise exception 'photo_upload_failed'; end if;

  task_id := public.write_project(jsonb_build_object('action','save_task','projectId',parent,'item',request_item));
  new_choice := public.write_project_choice(jsonb_build_object('action','save_choice','projectId',parent,
    'projectUnifyContract',true,'item',jsonb_build_object('task_id',task_id)));
  select d.candidate_list_id into strict destination_list from public.project_decisions d where d.id=new_choice;
  update public.project_lists set columns=staged.columns where id=destination_list;
  insert into public.project_list_items(id,list_id,family_id,title,status,price,links,"values",tags,done_tags,memo,sort_order)
  select candidate.id,destination_list,family,candidate.title,'candidate',candidate.price,candidate.links,candidate."values",
    '{}','{}',candidate.memo,candidate.sort_order
  from jsonb_to_recordset(staged.items) candidate(id uuid,title text,price numeric,links text[],"values" jsonb,memo text,sort_order integer);
  insert into public.project_photos(id,family_id,item_id,storage_path,thumb_path,created_by,is_ready,sort_order)
  select photo.id,family,photo.candidate,photo.destination,photo.thumbnail,actor,true,photo.sort_order
  from jsonb_to_recordset(staged.photos) photo(id uuid,candidate uuid,destination text,thumbnail text,sort_order integer);
  update private.project_list_transfers t set choice_id=new_choice, items='[]',photos='[]' where t.id=transfer;
  return jsonb_build_object('id',new_choice);
end $$;
revoke all on function public.transfer_project_list(jsonb,text) from public,anon;
grant execute on function public.transfer_project_list(jsonb,text) to authenticated;

COMMIT;
