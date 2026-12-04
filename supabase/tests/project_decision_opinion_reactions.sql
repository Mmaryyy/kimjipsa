-- PRJ-05 / SCN-PRJ-2: opinion reactions, family isolation, and withdrawal.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  author_id uuid := gen_random_uuid();
  reactor_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  household uuid := gen_random_uuid();
  other_household uuid := gen_random_uuid();
  project uuid;
  decision uuid;
  author_opinion uuid;
begin
  insert into auth.users(id) values (owner_id), (author_id), (reactor_id), (outsider_id);
  insert into public.users(id, provider, provider_user_id, display_name,
    terms_accepted_at, privacy_accepted_at, terms_version)
    select id, 'google', id::text, '테스트', now(), now(), 'test'
    from unnest(array[owner_id, author_id, reactor_id, outsider_id]) as u(id);
  insert into public.families(id, name)
    values (household, '프로젝트'), (other_household, '격리 확인');
  insert into public.memberships(user_id, family_id, role)
    values (owner_id, household, 'admin'), (author_id, household, 'member'),
      (reactor_id, household, 'member'), (outsider_id, other_household, 'admin');

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  project := public.write_project(jsonb_build_object('action', 'save_project', 'choicesContract', true, 'item',
    '{"title":"여행","description":"","status":"active","modules":["decisions"]}'::jsonb));
  decision:=public.write_project_choice(jsonb_build_object('action','save_choice','projectId',project,
    'item',jsonb_build_object('question','시간을 정할까요?','area_id',null,'task_id',null,'due_on',null)));
  perform set_config('request.jwt.claim.sub',author_id::text,true);
  perform public.write_project_choice(jsonb_build_object('action','save_choice_opinion','projectId',project,'id',decision,'item',jsonb_build_object('opinion','저녁')));
  select id into author_opinion from public.project_decision_opinions where decision_id=decision and user_id=author_id;
  -- Only the privileged fixture setup can seed retained legacy reactions.
  reset role;
  insert into public.project_decision_opinion_reactions(family_id,opinion_id,user_id,reaction) values(household,author_opinion,reactor_id,'up');
  set local role authenticated;
  begin
    perform public.write_project_decision_opinion(jsonb_build_object('action','set_decision_opinion_reaction','projectId',project,'id',decision,'opinionId',author_opinion,'reaction','down'));
    raise exception 'legacy_reaction_write_allowed';
  exception when raise_exception then if sqlerrm<>'choices_reload_required' then raise; end if; end;
  perform public.write_project_choice(jsonb_build_object('action','save_choice_opinion','projectId',project,'id',decision,'item',jsonb_build_object('opinion','저녁도 괜찮아요')));
  if not exists(select from public.project_decision_opinion_reactions where opinion_id=author_opinion and reaction='up') then raise exception 'legacy_reaction_lost'; end if;
  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  if exists(select from public.project_decision_opinion_reactions where opinion_id=author_opinion) then raise exception 'foreign_reaction_visible'; end if;
  perform set_config('request.jwt.claim.sub',reactor_id::text,true);
  perform public.withdraw_account();
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  if exists(select from public.project_decision_opinion_reactions where user_id=reactor_id) then raise exception 'withdrawn_reaction_retained'; end if;
end $$;
rollback;
