-- After 20261207000000. Author-only in this task; operator runs on an isolated remote test DB.
begin;
do $$
declare
 actor uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); family uuid:=gen_random_uuid(); other_family uuid:=gen_random_uuid();
 project uuid; independent uuid; choice uuid; linked uuid; candidate uuid; task uuid; transfer jsonb; transferred uuid; photo uuid; result jsonb;
 first_column uuid:=gen_random_uuid(); second_column uuid:=gen_random_uuid();
begin
 insert into auth.users(id) values(actor),(outsider);
 insert into public.users(id,provider,provider_user_id,display_name,terms_accepted_at,privacy_accepted_at,terms_version)
 values(actor,'google',actor::text,'테스트',now(),now(),'test'),(outsider,'google',outsider::text,'외부',now(),now(),'test');
 insert into public.families(id,name) values(family,'목록 테스트'),(other_family,'다른 가정');
 insert into public.memberships(user_id,family_id,role) values(actor,family,'admin'),(outsider,other_family,'admin');
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 project:=public.write_project(jsonb_build_object('action','save_project','choicesContract',true,'item',
   '{"title":"목록 테스트","description":"","status":"active","modules":["lists","decisions"]}'::jsonb));
 independent:=public.write_project_choice(jsonb_build_object('action','save_list','projectId',project,'item',
   '{"kind":"candidates","name":"자료","tags":[],"quantity_list_id":null,"quantity_tag_key":null}'::jsonb
   ||jsonb_build_object('columns',jsonb_build_array(
     jsonb_build_object('key',first_column,'label','참고','type','text','options','[]'::jsonb),
     jsonb_build_object('key',second_column,'label','참고','type','text','options','[]'::jsonb)))));
  task:=public.write_project(jsonb_build_object('action','save_task','projectId',project,'item',
    '{"title":"고르기","area_id":null,"assignee_kind":"unassigned","assignee_id":null,"status":"todo","starts_on":null,"due_on":null,"depends_note":"","memo":""}'::jsonb));
 choice:=public.write_project_choice(jsonb_build_object('action','save_choice','projectUnifyContract',true,'projectId',project,'item',
   jsonb_build_object('task_id',task)));
 select candidate_list_id into linked from public.project_decisions where id=choice;
 if not exists(select from public.read_project_list_links(project) where list_id=independent and choice_id is null)
 or not exists(select from public.read_project_list_links(project) where list_id=linked and choice_id=choice)
 then raise exception 'classification_failed'; end if;
 begin
   perform public.write_project_choice(jsonb_build_object('action','delete_list','projectId',project,'id',linked));
   raise exception 'linked_list_deleted';
 exception when raise_exception then if sqlerrm<>'invalid_project' then raise; end if; end;
 reset role;
 update public.projects set modules=array['lists'] where id=project;
 set local role authenticated;
 if exists(select from public.project_lists where id=linked)
 or exists(select from public.project_decisions where id=choice)
 or not exists(select from public.project_lists where id=independent)
 then raise exception 'lists_only_rls_failed'; end if;
 candidate:=public.write_project_choice(jsonb_build_object('action','save_list_item','projectId',project,'listId',independent,'item',
   '{"title":"자료 하나","status":"selected","price":100,"links":[],"tags":[],"done_tags":[],"memo":"원문"}'::jsonb
   ||jsonb_build_object('values',jsonb_build_object(first_column::text,'원문 하나',second_column::text,'원문 둘'))));
 begin
  perform public.write_project_choice(jsonb_build_object('action','set_candidate_vote','projectId',project,'listId',independent,'id',candidate,'vote','up'));
   raise exception 'standalone_vote_accepted';
 exception when raise_exception then if sqlerrm<>'choices_reload_required' then raise; end if; end;
 photo:=public.write_project_choice(jsonb_build_object('action','reserve_list_photo','projectId',project,'listId',independent,'id',candidate,'uploadId',gen_random_uuid()));
 if not private.can_access_project_photo(family||'/'||candidate||'/'||photo||'.jpg',true) then raise exception 'standalone_photo_permission'; end if;
 begin
   perform public.write_project_choice(jsonb_build_object('action','delete_list','projectId',project,'id',linked));
   raise exception 'hidden_linked_list_deleted';
 exception when raise_exception then if sqlerrm<>'invalid_project' then raise; end if; end;
 reset role;
 result:=private.agent_project_read(family,project);
 if jsonb_array_length(result->'lists')<>1 or jsonb_array_length(result->'decisions')<>0
 or result->'lists'->0->'items'->0->>'title'<>'자료 하나'
 or result::text ~ 'candidate_list_id|storage_path|upload_key|source_ref' then raise exception 'standalone_agent_read'; end if;
 if result->'lists'->0->'items'->0->'values' is distinct from '[{"label":"참고","value":"원문 하나"},{"label":"참고","value":"원문 둘"}]'::jsonb
 or result->'lists'->0->'columns'->0 ? 'key'
 or position(first_column::text in (result->'lists')::text)>0
 or position(second_column::text in (result->'lists')::text)>0 then raise exception 'standalone_agent_labelled_values'; end if;
 if exists(select from private.project_deadlines(family,current_date,current_date+6) where id=independent) then raise exception 'list_has_decision_deadline'; end if;
 update public.projects set modules=array['decisions'] where id=project;
 set local role authenticated;
 if exists(select from public.project_lists where id=independent) or not exists(select from public.project_lists where id=linked) then raise exception 'decisions_only_rls_failed'; end if;
 begin
   perform public.write_project_choice(jsonb_build_object('action','delete_list','projectId',project,'id',independent));
   raise exception 'hidden_independent_deleted';
 exception when raise_exception then if sqlerrm<>'project_not_found' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 if exists(select from public.project_lists where project_id=project) or exists(select from public.read_project_list_links(project)) then raise exception 'other_family_read'; end if;
 begin
   perform public.write_project_choice(jsonb_build_object('action','delete_list','projectId',project,'id',independent));
   raise exception 'other_family_write';
 exception when raise_exception then if sqlerrm<>'project_not_found' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 reset role;
 update public.projects set modules=array['lists','decisions'] where id=project;
 set local role authenticated;
 transfer:=jsonb_build_object('projectId',project,'listId',independent,'transferId',gen_random_uuid(),'itemIds',jsonb_build_array(candidate),'item',
    '{"title":"자료에서 고르기","area_id":null,"assignee_kind":"unassigned","assignee_id":null,"status":"todo","starts_on":null,"due_on":null,"depends_note":"","memo":""}'::jsonb);
 perform public.transfer_project_list(transfer,'prepare');
 transferred:=(public.transfer_project_list(transfer,'finish')->>'id')::uuid;
 if transferred is null or (public.transfer_project_list(transfer,'prepare')->>'id')::uuid is distinct from transferred then raise exception 'transfer_retry'; end if;
 if not exists(select from public.project_list_items where id=candidate and list_id=independent)
 or not exists(select from public.project_list_items i join public.project_decisions d on d.candidate_list_id=i.list_id
   where d.id=transferred and d.task_id is not null and i.id<>candidate and i.title='자료 하나' and i.status='candidate')
 then raise exception 'transfer_copy_failed'; end if;
 perform public.write_project_choice(jsonb_build_object('action','delete_choice','projectId',project,'id',choice));
 if exists(select from public.project_lists where id=linked) or not exists(select from public.project_lists where id=independent) then raise exception 'choice_delete_boundary'; end if;
 perform public.write_project_choice(jsonb_build_object('action','delete_list','projectId',project,'id',independent));
 if exists(select from public.project_list_items where id=candidate) then raise exception 'standalone_delete_boundary'; end if;
end $$;
rollback;
