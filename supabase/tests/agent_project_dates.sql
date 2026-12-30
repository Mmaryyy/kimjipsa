-- BOT-07 / PRJ-03 / PRJ-04: run only in a disposable migrated database.
-- All fixtures are synthetic; the transaction rolls back even after successful assertions.
begin;
create temporary table assertion_results(message text);
create function pg_temp.assert_true(ok boolean, message text) returns void
language plpgsql as $$ begin
  if ok is distinct from true then raise exception 'assertion_failed: %', message; end if;
  insert into pg_temp.assertion_results values(message);
end $$;

insert into auth.users(id) values
  ('10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002'),
  ('10000000-0000-4000-8000-000000000003');
insert into public.users(id,provider,provider_user_id,display_name,terms_accepted_at,privacy_accepted_at,terms_version)
select id,'google',id::text,'테스트',now(),now(),'test' from auth.users
where id in ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003');
insert into public.families(id,name) values
  ('20000000-0000-4000-8000-000000000001','테스트 가정'),
  ('20000000-0000-4000-8000-000000000002','다른 가정');
insert into public.memberships(user_id,family_id,role) values
  ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','admin'),
  ('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','member'),
  ('10000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002','admin');
insert into public.projects(id,family_id,title,description,starts_on,target_on,status,modules,budget_limit,sort_order,source_ref) values
  ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','정식 프로젝트','보존 설명','2027-01-01','2027-12-31','active',array['lists','decisions','budget','reservations'],123456,7,'test:project'),
  ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','같은 가정 다른 프로젝트','','2027-01-01','2027-12-31','active','{}',null,8,'test:other-project'),
  ('30000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002','다른 가정 프로젝트','','2027-01-01','2027-12-31','active','{}',null,1,'test:foreign-project');
insert into public.project_areas(id,family_id,project_id,name,source_ref) values
  ('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','보존 영역','test:area');
insert into public.events(id,family_id,owner_id,visibility,start_date,end_date,is_all_day) values
  ('50000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','shared','2027-02-01','2027-02-01',true);
insert into public.project_milestones(id,family_id,project_id,area_id,title,starts_on,ends_on,is_tentative,memo,event_id,source_ref) values
  ('60000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','정식 마일스톤','2027-02-01','2027-02-03',false,'보존 메모','50000000-0000-4000-8000-000000000001','test:milestone');
insert into public.project_tasks(id,family_id,project_id,area_id,title,assignee_kind,assignee_id,status,starts_on,due_on,depends_note,memo,completed_by,completed_at,source_ref) values
  ('70000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','정식 할 일','member','10000000-0000-4000-8000-000000000002','done','2027-02-01','2027-02-03','보존 선행','보존 할 일 메모','10000000-0000-4000-8000-000000000001','2026-12-01T01:02:03Z','test:task');

create function pg_temp.date_action(kind text, target uuid, dates jsonb) returns jsonb
language plpgsql as $$ declare snapshot jsonb; begin
  if kind='project' then select to_jsonb(p) into snapshot from public.projects p where id=target;
  elsif kind='milestone' then select to_jsonb(m) into snapshot from public.project_milestones m where id=target;
  else select to_jsonb(t) into snapshot from public.project_tasks t where id=target; end if;
  return jsonb_build_object('domain','project','label','가짜 라벨','payload',jsonb_build_object(
    'action','set_dates','projectId','30000000-0000-4000-8000-000000000001','targetType',kind,'id',target,'dates',dates),
    'expected',jsonb_build_object(target::text,md5(snapshot::text)));
end $$;

-- Tracer 1: actual prepare -> confirm executor wrapper -> existing write_project.
do $$ declare
  family uuid := '20000000-0000-4000-8000-000000000001';
  actor uuid := '10000000-0000-4000-8000-000000000002';
  target uuid := '60000000-0000-4000-8000-000000000001';
  before_row jsonb; after_row jsonb; before_event jsonb; actions jsonb; proposal jsonb; result jsonb;
  count_before bigint;
begin
  select to_jsonb(m) into before_row from public.project_milestones m where id=target;
  select to_jsonb(e) into before_event from public.events e where id='50000000-0000-4000-8000-000000000001';
  select count(*) into count_before from public.project_milestones;
  actions := jsonb_build_array(pg_temp.date_action('milestone',target,'{"starts_on":"2027-02-02"}'));
  proposal := private.prepare_agent_actions(family,actor,actions);
  perform pg_temp.assert_true(proposal->0->>'label' like '%정식 프로젝트%정식 마일스톤%2027.02.02%할까요?', 'canonical milestone proposal label with explicit requested date');
  perform pg_temp.assert_true((select to_jsonb(m)=before_row from public.project_milestones m where id=target),'proposal must not mutate row');
  perform pg_temp.assert_true(proposal->0->'payload'=actions->0->'payload','proposal preserves sparse payload');
  perform pg_temp.assert_true(not (private.agent_project_date_command(family,proposal->0->'payload') ?| array['choicesContract','choiceId']),'milestone helper emits no choice contract/link fields');
  result := private.execute_agent_actions(family,actor,'shared',proposal);
  select to_jsonb(m) into after_row from public.project_milestones m where id=target;
  perform pg_temp.assert_true(after_row->>'starts_on'='2027-02-02','confirmed milestone start updated');
  perform pg_temp.assert_true(after_row-'starts_on'=before_row-'starts_on','all other milestone fields preserved');
  perform pg_temp.assert_true((select count(*)=count_before from public.project_milestones),'milestone identity/count preserved');
  perform pg_temp.assert_true((select to_jsonb(e)=before_event from public.events e where id='50000000-0000-4000-8000-000000000001'),'linked event untouched');
  perform pg_temp.assert_true(result->0->'result'->>'id'=target::text and result->0->>'label' like '%했어요.','applied canonical label and original id');
end $$;
select 'PASS tracer 1: milestone proposal + confirmed sparse update preserves identity/nondate fields/calendar' as test;
-- Tracer 2: readers expose revision snapshots for all editable resource types.
do $$ declare
  family uuid := '20000000-0000-4000-8000-000000000001';
  parent_id uuid := '30000000-0000-4000-8000-000000000001';
  data jsonb; expected_revision text;
begin
  data := private.agent_project_read(family,parent_id);
  select md5(to_jsonb(p)::text) into expected_revision from public.projects p where id=parent_id;
  perform pg_temp.assert_true(data->'project'->>'revision'=expected_revision,'project read exposes full row revision');
  select md5(to_jsonb(m)::text) into expected_revision from public.project_milestones m where id='60000000-0000-4000-8000-000000000001';
  perform pg_temp.assert_true(data->'milestones'->0->>'revision'=expected_revision,'milestone read exposes full row revision');
  perform pg_temp.assert_true(data->'milestones'->0 @> '{"id":"60000000-0000-4000-8000-000000000001","area_id":"40000000-0000-4000-8000-000000000001","title":"정식 마일스톤","starts_on":"2027-02-02","ends_on":"2027-02-03","is_tentative":false,"memo":"보존 메모","event_id":"50000000-0000-4000-8000-000000000001"}', 'milestone read fields');
  select md5(to_jsonb(t)::text) into expected_revision from public.project_tasks t where id='70000000-0000-4000-8000-000000000001';
  perform pg_temp.assert_true(data->'tasks'->0->>'revision'=expected_revision,'existing task revisions unchanged');
  perform pg_temp.assert_true(data ?& array['members','areas','tasks','decisions','lists','reservations','expenses'],'all existing sections remain');
  perform pg_temp.assert_true(jsonb_array_length(private.agent_project_read(family,null)->'projects')=2,'project list retains family scoping');
end $$;
select 'PASS tracer 2: full-row project/milestone revisions and unchanged task revisions' as test;
-- Live writer characterization: keep its legacy-project guard and establish a genuine task link.
insert into public.project_lists(id,family_id,project_id,kind,name,columns,tags,sort_order) values
  ('91000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','candidates','보존 결정 후보','[]','[]',1);
insert into public.project_decisions(id,family_id,project_id,question,status,options,final_choice,candidate_list_id) values
  ('90000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','보존 결정','decided','보존 후보','보존 선택','91000000-0000-4000-8000-000000000001');
do $$ declare
  parent_id uuid := '30000000-0000-4000-8000-000000000001';
  task_target uuid := '70000000-0000-4000-8000-000000000001';
  before_row jsonb; command jsonb; rejected boolean := false;
begin
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
  select to_jsonb(p) into before_row from public.projects p where id=parent_id;
  command := jsonb_build_object('action','save_project','projectId',parent_id,'id',parent_id,'item',before_row);
  begin
    perform public.write_project(command);
  exception when others then
    if sqlerrm <> 'choices_reload_required' then raise; end if;
    rejected := true;
  end;
  perform pg_temp.assert_true(rejected,'actual live writer rejects legacy save_project lacking choicesContract');
  perform pg_temp.assert_true((select to_jsonb(p)=before_row from public.projects p where id=parent_id),'legacy guard rejection preserves project');
  -- Fixture save commands, unlike date-only model inputs, explicitly satisfy the live contract.
  perform public.write_project(command || '{"choicesContract":true}'::jsonb);
  select jsonb_build_object('action','save_task','projectId',parent_id,'id',task_target,'item',to_jsonb(t),
    'choiceId','90000000-0000-4000-8000-000000000001') into command from public.project_tasks t where id=task_target;
  perform public.write_project(command);
  perform pg_temp.assert_true((select d.task_id=task_target from public.project_decisions d where id='90000000-0000-4000-8000-000000000001'),'actual live writer establishes decision-task link');
  perform set_config('request.jwt.claim.sub','',true);
end $$;
select 'PASS live writer: legacy choicesContract guard and real decision-task link fixture' as test;
-- Chronological integration: the final reader must retain the December 28 contract.
insert into public.project_lists(id,family_id,project_id,kind,name,columns,tags,sort_order) values
  ('91000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','candidates','독립 후보','[{"key":"cost","label":"가격","type":"number"}]','[]',2);
insert into public.project_list_items(id,family_id,list_id,title,price,links,"values",tags,done_tags,memo,sort_order) values
  ('92000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000002','독립 후보 항목',98765,array['https://example.test/candidate'],'{"cost":12345}','{}','{}','후보 메모',0);
insert into public.project_reservations(id,family_id,project_id,area_id,title,kind,status,starts_on,ends_on,reference_no,links,cancel_deadline,payment_deadline,total_amount,paid_amount,memo) values
  ('93000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','통합 예약','lodging','booked','2027-04-01','2027-04-02','예약 번호',array['https://example.test/reservation'],'2027-03-01','2027-03-10',100000,40000,'예약 비공개 메모');
insert into public.project_expenses(id,family_id,project_id,area_id,title,estimated_amount,planned_on,actual_amount,paid_on,payer_id,links,memo,reservation_id) values
  ('94000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','원본 연결 지출',100000,'2027-03-10',40000,'2027-02-20','10000000-0000-4000-8000-000000000002','{}','원본 연결 지출 메모','93000000-0000-4000-8000-000000000001'),
  ('94000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',null,'독립 지출',3000,'2027-03-11',null,null,null,array['https://example.test/expense'],'독립 지출 메모',null);
do $$ declare
  family uuid := '20000000-0000-4000-8000-000000000001';
  parent_id uuid := '30000000-0000-4000-8000-000000000001';
  original_modules text[]; data jsonb; expense jsonb; standalone jsonb; candidate jsonb;
begin
  select modules into original_modules from public.projects where id=parent_id;
  data := private.agent_project_read(family,parent_id);
  perform pg_temp.assert_true(data->'decisions'->0->>'task_id'='70000000-0000-4000-8000-000000000001','final reader retains decision task_id');
  perform pg_temp.assert_true(jsonb_array_length(data->'lists')=1,'only standalone candidates appear in lists');
  candidate := data->'lists'->0->'items'->0;
  perform pg_temp.assert_true(candidate->>'title'='독립 후보 항목' and not (candidate ? 'price'),'standalone candidate omits legacy top-level price');
  perform pg_temp.assert_true(candidate->'values'='[{"label":"가격","value":12345}]'::jsonb,'labelled custom candidate values survive');
  perform pg_temp.assert_true(jsonb_array_length(data->'expenses')=2,'unified expenses include reservation once and unlinked expense once');
  select value into expense from jsonb_array_elements(data->'expenses') where value->>'reservation_id'='93000000-0000-4000-8000-000000000001';
  perform pg_temp.assert_true(expense @> '{"id":"93000000-0000-4000-8000-000000000001","area_id":"40000000-0000-4000-8000-000000000001","title":"통합 예약","estimated_amount":100000,"planned_on":"2027-03-10","actual_amount":40000,"paid_on":"2027-02-20","payer_id":"10000000-0000-4000-8000-000000000002","remaining_amount":60000,"reservation_status":"booked","memo":"예약 비공개 메모","links":["https://example.test/reservation"]}','reservation-derived expense retains amounts, payment metadata and reservation details');
  perform pg_temp.assert_true(not exists(select from jsonb_array_elements(data->'expenses') e where e->>'id'='94000000-0000-4000-8000-000000000001'),'linked raw expense is not double counted');
  select value into standalone from jsonb_array_elements(data->'expenses') where value->>'id'='94000000-0000-4000-8000-000000000002';
  perform pg_temp.assert_true(standalone @> '{"title":"독립 지출","estimated_amount":3000,"remaining_amount":3000,"reservation_id":null,"reservation_status":null,"memo":"독립 지출 메모","links":["https://example.test/expense"]}','standalone expense keeps unified nullable reservation fields');
  perform pg_temp.assert_true(data->'reservations'->0 @> '{"id":"93000000-0000-4000-8000-000000000001","reference_no":"예약 번호","total_amount":100000,"paid_amount":40000,"memo":"예약 비공개 메모"}','enabled reservations retain their existing details');

  update public.projects set modules=array['budget'] where id=parent_id;
  data := private.agent_project_read(family,parent_id);
  select value into expense from jsonb_array_elements(data->'expenses') where value->>'reservation_id'='93000000-0000-4000-8000-000000000001';
  perform pg_temp.assert_true(data->'reservations'='[]'::jsonb and jsonb_array_length(data->'expenses')=2,'budget-only module retains unified expenses but hides reservations');
  perform pg_temp.assert_true(expense->>'memo'='' and expense->'links'='[]'::jsonb and expense->>'remaining_amount'='60000','budget-only reservation expense redacts reservation memo/links but preserves amounts');
  perform pg_temp.assert_true(data->'decisions'='[]'::jsonb and data->'lists'='[]'::jsonb,'disabled decisions and lists remain hidden');
  perform pg_temp.assert_true(jsonb_array_length(data->'tasks')=1 and jsonb_array_length(data->'milestones')=1,'tasks and date-editable milestones do not require optional modules');

  update public.projects set modules=array['reservations'] where id=parent_id;
  data := private.agent_project_read(family,parent_id);
  perform pg_temp.assert_true(jsonb_array_length(data->'reservations')=1 and data->'expenses'='[]'::jsonb,'reservations-only module hides unified budget expenses');
  update public.projects set modules='{}' where id=parent_id;
  data := private.agent_project_read(family,parent_id);
  perform pg_temp.assert_true(data->'reservations'='[]'::jsonb and data->'expenses'='[]'::jsonb and data->'decisions'='[]'::jsonb and data->'lists'='[]'::jsonb,'all optional module sections hide when disabled');
  update public.projects set modules=original_modules where id=parent_id;
end $$;
select 'PASS chronological reader: task links, candidate price removal, unified budget and module-sensitive visibility' as test;
-- Tracer 3: project/task dates also route through the existing authorized writer.
do $$ declare
  family uuid := '20000000-0000-4000-8000-000000000001';
  actor uuid := '10000000-0000-4000-8000-000000000002';
  target uuid; kind text; actions jsonb; before_row jsonb; after_row jsonb; decision_before jsonb; translated jsonb;
begin
  select to_jsonb(d) into decision_before from public.project_decisions d where id='90000000-0000-4000-8000-000000000001';
  foreach kind in array array['project','task'] loop
    target := case kind when 'project' then '30000000-0000-4000-8000-000000000001'::uuid else '70000000-0000-4000-8000-000000000001'::uuid end;
    if kind='project' then select to_jsonb(p) into before_row from public.projects p where id=target;
    else select to_jsonb(t) into before_row from public.project_tasks t where id=target; end if;
    actions := jsonb_build_array(pg_temp.date_action(kind,target,'{"starts_on":"2027-02-02"}'));
    actions := private.prepare_agent_actions(family,actor,actions);
    perform pg_temp.assert_true(not (actions->0->'payload' ?| array['choicesContract','choiceId']),kind||' model/proposal remains date-only');
    perform private.execute_agent_actions(family,actor,'shared',actions);
    translated := private.agent_project_date_command(family,actions->0->'payload');
    perform pg_temp.assert_true(case when kind='project' then translated->'choicesContract'='true'::jsonb else not (translated ? 'choicesContract') end,kind||' server derives choicesContract only for project');
    perform pg_temp.assert_true(not (translated ? 'choiceId'),kind||' helper never touches decision-task links');
    perform pg_temp.assert_true((select to_jsonb(d)=decision_before from public.project_decisions d where id='90000000-0000-4000-8000-000000000001'),kind||' date edit preserves entire linked decision including task_id');
    if kind='project' then select to_jsonb(p) into after_row from public.projects p where id=target;
    else select to_jsonb(t) into after_row from public.project_tasks t where id=target; end if;
    perform pg_temp.assert_true(after_row->>'starts_on'='2027-02-02',kind||' start updated');
    perform pg_temp.assert_true(after_row-'starts_on'=before_row-'starts_on',kind||' all nondate fields including completion metadata preserved');
  end loop;
end $$;
select 'PASS tracer 3: project/task sparse dates preserve all nondate fields and completed metadata' as test;
-- Changing a linked task deadline intentionally synchronizes only the decision deadline.
do $$ declare
  family uuid := '20000000-0000-4000-8000-000000000001';
  actor uuid := '10000000-0000-4000-8000-000000000002';
  target uuid := '70000000-0000-4000-8000-000000000001';
  before_task jsonb; before_decision jsonb; before_list jsonb; after_task jsonb; after_decision jsonb;
  due_value jsonb; actions jsonb; data jsonb;
begin
  -- Restore the original deadline on the last pass so later boundary fixtures stay unchanged.
  for due_value in select value from jsonb_array_elements('["2027-02-04",null,"2027-02-03"]'::jsonb) loop
    select to_jsonb(t) into before_task from public.project_tasks t where id=target;
    select to_jsonb(d) into before_decision from public.project_decisions d where task_id=target;
    select to_jsonb(l) into before_list from public.project_lists l where id=(before_decision->>'candidate_list_id')::uuid;
    actions := private.prepare_agent_actions(family,actor,jsonb_build_array(pg_temp.date_action('task',target,jsonb_build_object('due_on',due_value))));
    perform private.execute_agent_actions(family,actor,'shared',actions);
    select to_jsonb(t) into after_task from public.project_tasks t where id=target;
    select to_jsonb(d) into after_decision from public.project_decisions d where task_id=target;
    perform pg_temp.assert_true(after_task=before_task||jsonb_build_object('due_on',due_value),'linked task edit/clear preserves every field except requested due_on');
    perform pg_temp.assert_true(after_decision=before_decision||jsonb_build_object('due_on',due_value),'decision due_on intentionally syncs while task link and all other metadata remain unchanged');
    perform pg_temp.assert_true((select to_jsonb(l)=before_list from public.project_lists l where id=(before_decision->>'candidate_list_id')::uuid),'linked task due_on edit/clear leaves candidate list unchanged');
    data := private.agent_project_read(family,'30000000-0000-4000-8000-000000000001');
    perform pg_temp.assert_true(data->'decisions'->0->'due_on'=due_value and data->'decisions'->0->>'task_id'=target::text,'final reader exposes synced decision due_on and preserved task_id');
  end loop;
end $$;
select 'PASS linked deadline: edit and clear intentionally sync decision due_on without other metadata changes' as test;
-- Characterization/negative tests for the date command boundary and unchanged executor paths.
create function pg_temp.project_state() returns jsonb language sql as $$
  select jsonb_build_object(
    'projects',(select jsonb_agg(to_jsonb(p) order by id) from public.projects p),
    'milestones',(select jsonb_agg(to_jsonb(m) order by id) from public.project_milestones m),
    'tasks',(select jsonb_agg(to_jsonb(t) order by id) from public.project_tasks t),
    'decisions',(select jsonb_agg(to_jsonb(d) order by id) from public.project_decisions d),
    'lists',(select jsonb_agg(to_jsonb(l) order by id) from public.project_lists l),
    'events',(select jsonb_agg(to_jsonb(e) order by id) from public.events e),
    'inventory',(select jsonb_agg(to_jsonb(i) order by id) from public.inventory_items i));
$$;
create function pg_temp.expect_rejected(actions jsonb, expected_error text, execute boolean default false,
  actor uuid default '10000000-0000-4000-8000-000000000002') returns void language plpgsql as $$
declare before_state jsonb := pg_temp.project_state(); rejected boolean := false;
begin
  begin
    if execute then perform private.execute_agent_actions('20000000-0000-4000-8000-000000000001',actor,'shared',actions);
    else perform private.prepare_agent_actions('20000000-0000-4000-8000-000000000001',actor,actions); end if;
  exception when others then
    if sqlerrm <> expected_error then raise exception 'wrong rejection: expected %, got %',expected_error,sqlerrm; end if;
    rejected := true;
  end;
  perform pg_temp.assert_true(rejected,'expected rejection: '||expected_error);
  perform pg_temp.assert_true(pg_temp.project_state()=before_state,'rejected operation leaves all rows and counts unchanged');
end $$;

do $$ declare
  family uuid := '20000000-0000-4000-8000-000000000001';
  actor uuid := '10000000-0000-4000-8000-000000000002';
  target uuid := '60000000-0000-4000-8000-000000000001';
  action jsonb; bad jsonb; value jsonb; actions jsonb; before_row jsonb; after_row jsonb; kind text; end_field text;
begin
  action := pg_temp.date_action('milestone',target,'{"starts_on":"2027-02-02"}');
  -- Exact sparse key/value shape, strict ISO Gregorian date validation, nondate-field rejection.
  for value in select v from jsonb_array_elements('["2027-02-29","2027-02-30","2027-13-01","2027-00-01","2027-01-00","0000-01-01","2027-2-02","2027-02-02T00:00:00Z","tomorrow","infinity","",123,true,[],{}]'::jsonb) v loop
    bad := jsonb_set(action,'{payload,dates}',jsonb_build_object('starts_on',value));
    perform pg_temp.expect_rejected(jsonb_build_array(bad),'invalid_project');
    perform pg_temp.expect_rejected(jsonb_build_array(bad),'invalid_project',true);
  end loop;
  for value in select v from jsonb_array_elements('[{},null,[],"2027-02-02",{"due_on":"2027-02-03"},{"title":"spoof"},{"starts_on":"2027-02-04"},{"ends_on":"2027-02-01"},{"starts_on":null}]'::jsonb) v loop
    bad := jsonb_set(action,'{payload,dates}',value);
    perform pg_temp.expect_rejected(jsonb_build_array(bad),'invalid_project');
    perform pg_temp.expect_rejected(jsonb_build_array(bad),'invalid_project',true);
  end loop;
  foreach kind in array array['title','item','status','event_id','family_id','is_tentative','source_ref','completed_by'] loop
    bad := jsonb_set(action,array['payload',kind],'"spoof"'::jsonb);
    perform pg_temp.expect_rejected(jsonb_build_array(bad),'invalid_project');
    perform pg_temp.expect_rejected(jsonb_build_array(bad),'invalid_project',true);
  end loop;
  -- Choice metadata is server-owned and forbidden even when the supplied value is true/null.
  foreach kind in array array['project','milestone','task'] loop
    foreach end_field in array array['choicesContract','choiceId'] loop
      bad := pg_temp.date_action(kind,case kind when 'project' then '30000000-0000-4000-8000-000000000001'::uuid
        when 'milestone' then target else '70000000-0000-4000-8000-000000000001'::uuid end,'{"starts_on":"2027-02-02"}');
      bad := jsonb_set(bad,array['payload',end_field],case end_field when 'choicesContract' then 'true'::jsonb else 'null'::jsonb end);
      perform pg_temp.expect_rejected(jsonb_build_array(bad),'invalid_project');
      perform pg_temp.expect_rejected(jsonb_build_array(bad),'invalid_project',true);
    end loop;
  end loop;
  perform pg_temp.expect_rejected(jsonb_build_array(jsonb_set(action,'{payload,targetType}','"reservation"')),'invalid_project');
  perform pg_temp.expect_rejected(jsonb_build_array(action #- '{payload,targetType}'),'invalid_project');
  perform pg_temp.expect_rejected(jsonb_build_array(action #- '{payload,dates}'),'invalid_project');
  perform pg_temp.expect_rejected(jsonb_build_array(jsonb_set(action,'{payload,id}','"not-a-uuid"')),'invalid_project');
  perform pg_temp.expect_rejected(jsonb_build_array(jsonb_set(action,'{payload,id}','"not-a-uuid"')),'invalid_project',true);
  perform pg_temp.expect_rejected(jsonb_build_array(jsonb_set(action,'{payload,projectId}','"not-a-uuid"')),'invalid_project');
  perform pg_temp.expect_rejected(jsonb_build_array(jsonb_set(action,'{payload,projectId}','"not-a-uuid"')),'invalid_project',true);
  perform pg_temp.expect_rejected(jsonb_build_array(jsonb_set(action,'{payload,projectId}','"30000000-0000-4000-8000-000000000002"')),'project_not_found');
  perform pg_temp.expect_rejected(jsonb_build_array(jsonb_set(action,'{payload,projectId}','"30000000-0000-4000-8000-000000000003"')),'project_not_found');
  perform pg_temp.expect_rejected(jsonb_build_array(jsonb_set(action,'{payload,id}','"60000000-0000-4000-8000-000000000099"')),'project_not_found');
  perform pg_temp.expect_rejected(jsonb_build_array(action),'forbidden',true,'10000000-0000-4000-8000-000000000003');
  perform pg_temp.expect_rejected(jsonb_build_array(action),'forbidden',true,null);
  -- Missing, stale and wrong-resource snapshots are refused even with a valid sparse payload.
  perform pg_temp.expect_rejected(jsonb_build_array(action-'expected'),'state_conflict',true);
  perform pg_temp.expect_rejected(jsonb_build_array(jsonb_set(action,'{expected}','{}')),'state_conflict',true);
  perform pg_temp.expect_rejected(jsonb_build_array(jsonb_set(action,array['expected',target::text],'"stale"')),'state_conflict',true);
  select jsonb_set(action,array['expected',target::text],to_jsonb(md5(to_jsonb(t)::text))) into bad from public.project_tasks t where id='70000000-0000-4000-8000-000000000001';
  perform pg_temp.expect_rejected(jsonb_build_array(bad),'state_conflict',true);
  bad := private.prepare_agent_actions(family,actor,jsonb_build_array(action));
  update public.project_milestones set memo='concurrent edit' where id=target;
  perform pg_temp.expect_rejected(bad,'state_conflict',true);
  update public.project_milestones set memo='보존 메모' where id=target;

  -- Explicit null clears; absent keys preserve. Milestone clearing derives tentative mode.
  select to_jsonb(m) into before_row from public.project_milestones m where id=target;
  actions := private.prepare_agent_actions(family,actor,jsonb_build_array(pg_temp.date_action('milestone',target,'{"ends_on":null}')));
  perform pg_temp.assert_true(actions->0->>'label' like '%종료 미정%할까요?','clear label explicitly says unset');
  perform private.execute_agent_actions(family,actor,'shared',actions);
  select to_jsonb(m) into after_row from public.project_milestones m where id=target;
  perform pg_temp.assert_true(after_row=before_row||'{"ends_on":null}'::jsonb,'clearing end preserves start and nondate fields');
  perform private.execute_agent_actions(family,actor,'shared',jsonb_build_array(pg_temp.date_action('milestone',target,'{"starts_on":null}')));
  perform pg_temp.assert_true((select starts_on is null and ends_on is null and is_tentative from public.project_milestones where id=target),'clear start with null end becomes tentative');
  perform pg_temp.expect_rejected(jsonb_build_array(pg_temp.date_action('milestone',target,'{"ends_on":"2027-02-05"}')),'invalid_project');
  perform private.execute_agent_actions(family,actor,'shared',jsonb_build_array(pg_temp.date_action('milestone',target,'{"starts_on":"2028-02-29","ends_on":"2028-02-29"}')));
  perform pg_temp.assert_true((select not is_tentative and starts_on='2028-02-29' and ends_on=starts_on from public.project_milestones where id=target),'valid leap/same-day dates set tentative false');
  perform private.execute_agent_actions(family,actor,'shared',jsonb_build_array(pg_temp.date_action('milestone',target,'{"starts_on":null,"ends_on":null}')));
  perform pg_temp.assert_true((select is_tentative and starts_on is null and ends_on is null from public.project_milestones where id=target),'both milestone dates clear together');

  foreach kind in array array['project','task'] loop
    target := case kind when 'project' then '30000000-0000-4000-8000-000000000001'::uuid else '70000000-0000-4000-8000-000000000001'::uuid end;
    end_field := case kind when 'project' then 'target_on' else 'due_on' end;
    action := pg_temp.date_action(kind,target,'{"starts_on":"2029-01-01"}');
    perform pg_temp.expect_rejected(jsonb_build_array(action),'invalid_project');
    perform pg_temp.expect_rejected(jsonb_build_array(action),'invalid_project',true);
    action := pg_temp.date_action(kind,target,jsonb_build_object(end_field,'2027-01-01'));
    perform pg_temp.expect_rejected(jsonb_build_array(action),'invalid_project');
    action := pg_temp.date_action(kind,target,jsonb_build_object(end_field,null));
    perform private.execute_agent_actions(family,actor,'shared',jsonb_build_array(action));
    if kind='project' then select to_jsonb(p) into before_row from public.projects p where id=target;
    else select to_jsonb(t) into before_row from public.project_tasks t where id=target; end if;
    perform pg_temp.assert_true(before_row->>end_field is null and before_row->>'starts_on'='2027-02-02',kind||' explicit end clears only end');
    perform private.execute_agent_actions(family,actor,'shared',jsonb_build_array(pg_temp.date_action(kind,target,'{"starts_on":null}')));
    if kind='project' then select to_jsonb(p) into after_row from public.projects p where id=target;
    else select to_jsonb(t) into after_row from public.project_tasks t where id=target; end if;
    perform pg_temp.assert_true(after_row=before_row||'{"starts_on":null}'::jsonb,kind||' clearing start preserves entire rest of row');
    perform pg_temp.expect_rejected(jsonb_build_array(jsonb_set(pg_temp.date_action(kind,target,'{"starts_on":null}'),'{expected}','{}')),'state_conflict',true);
    action := pg_temp.date_action(kind,target,'{"ends_on":null}');
    perform pg_temp.expect_rejected(jsonb_build_array(action),'invalid_project');
  end loop;
  action := pg_temp.date_action('project','30000000-0000-4000-8000-000000000002','{"starts_on":null}');
  perform pg_temp.expect_rejected(jsonb_build_array(action),'invalid_project');
end $$;
select 'PASS boundary: strict dates, null/tentative semantics, range merges, isolation, revisions, immutable rejection' as test;

-- The whole batch preflights before writes; a later stale project row cannot partially mutate inventory.
insert into public.inventory_items(id,family_id,name,mode,status) values
  ('80000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','보존 재고','status','enough');
do $$ declare family uuid:='20000000-0000-4000-8000-000000000001'; actor uuid:='10000000-0000-4000-8000-000000000002';
  inventory_action jsonb; date_action jsonb; actions jsonb; before_row jsonb;
begin
  select jsonb_build_object('domain','inventory','payload',jsonb_build_object('action','status','id',id,'status','none'),'expected',jsonb_build_object(id::text,md5(to_jsonb(i)::text))) into inventory_action from public.inventory_items i where id='80000000-0000-4000-8000-000000000001';
  date_action := pg_temp.date_action('milestone','60000000-0000-4000-8000-000000000001','{"starts_on":"2027-03-01"}');
  date_action := date_action-'expected';
  actions := private.prepare_agent_actions(family,actor,jsonb_build_array(inventory_action,date_action));
  perform pg_temp.assert_true(actions->1->>'label' not like '%할까요?','multi-action nominal confirmation suffix preserved');
  perform pg_temp.expect_rejected(actions,'state_conflict',true);
  -- Also prove rollback if a later action only becomes invalid after an earlier same-row update.
  actions := jsonb_build_array(
    pg_temp.date_action('milestone','60000000-0000-4000-8000-000000000001','{"starts_on":"2027-03-10"}'),
    pg_temp.date_action('milestone','60000000-0000-4000-8000-000000000001','{"ends_on":"2027-03-05"}'));
  -- Existing tentative milestone means end-only is invalid already, so use dated setup.
  update public.project_milestones set starts_on='2027-03-01',ends_on=null,is_tentative=false where id='60000000-0000-4000-8000-000000000001';
  actions := private.prepare_agent_actions(family,actor,jsonb_build_array(inventory_action,
    pg_temp.date_action('milestone','60000000-0000-4000-8000-000000000001','{"starts_on":"2027-03-10"}'),
    pg_temp.date_action('milestone','60000000-0000-4000-8000-000000000001','{"ends_on":"2027-03-05"}')));
  perform pg_temp.expect_rejected(actions,'invalid_project',true);
  -- Existing task completion still works through actual prepare and batching executor.
  update public.project_tasks set status='todo',completed_at=null,completed_by=null where id='70000000-0000-4000-8000-000000000001';
  select jsonb_build_array(jsonb_build_object('domain','project','payload',jsonb_build_object('action','set_task_done','projectId',project_id,'id',id,'done',true),'expected',jsonb_build_object(id::text,md5(to_jsonb(t)::text)))) into actions from public.project_tasks t where id='70000000-0000-4000-8000-000000000001';
  actions := private.prepare_agent_actions(family,actor,actions);
  perform private.execute_agent_actions(family,actor,'shared',actions);
  perform pg_temp.assert_true((select status='done' and completed_by=actor and completed_at is not null from public.project_tasks where id='70000000-0000-4000-8000-000000000001'),'existing task completion uses actor context');
  perform pg_temp.assert_true(nullif(current_setting('request.jwt.claim.sub',true),'') is null,'executor restores actor context');
  perform pg_temp.assert_true(not has_function_privilege('anon','private.agent_project_date_command(uuid,jsonb)','EXECUTE') and not has_function_privilege('authenticated','private.agent_project_date_command(uuid,jsonb)','EXECUTE'),'no new direct helper grants');
end $$;
select 'PASS batch: mixed-domain preflight and execution rollback; existing task completion; actor/ACL preservation' as test;

-- Legacy/imported rows may contain surrounding title spaces permitted by table constraints.
-- Date-only confirmation must not inherit write_project's ordinary form-title normalization.
do $$ declare
  family uuid := '20000000-0000-4000-8000-000000000001';
  actor uuid := '10000000-0000-4000-8000-000000000002';
  kind text; target uuid; before_row jsonb; after_row jsonb; actions jsonb;
begin
  foreach kind in array array['project','milestone','task'] loop
    target := case kind when 'project' then '30000000-0000-4000-8000-000000000001'::uuid
      when 'milestone' then '60000000-0000-4000-8000-000000000001'::uuid
      else '70000000-0000-4000-8000-000000000001'::uuid end;
    if kind='project' then update public.projects set title='  보존 제목  ' where id=target returning to_jsonb(projects.*) into before_row;
    elsif kind='milestone' then update public.project_milestones set title='  보존 제목  ' where id=target returning to_jsonb(project_milestones.*) into before_row;
    else update public.project_tasks set title='  보존 제목  ' where id=target returning to_jsonb(project_tasks.*) into before_row; end if;
    actions := private.prepare_agent_actions(family,actor,jsonb_build_array(pg_temp.date_action(kind,target,'{"starts_on":"2027-03-02"}')));
    perform private.execute_agent_actions(family,actor,'shared',actions);
    if kind='project' then select to_jsonb(p) into after_row from public.projects p where id=target;
    elsif kind='milestone' then select to_jsonb(m) into after_row from public.project_milestones m where id=target;
    else select to_jsonb(t) into after_row from public.project_tasks t where id=target; end if;
    perform pg_temp.assert_true(after_row-'starts_on'=before_row-'starts_on',kind||' legacy title exact preservation');
  end loop;
end $$;
select 'PASS legacy: date-only updates never normalize existing title whitespace' as test;
-- All date-feature private functions, including replaced definitions, stay inaccessible directly.
do $$ declare signature text; function_id oid; begin
  foreach signature in array array[
    'private.agent_project_date_command(uuid,jsonb)',
    'private.agent_project_read(uuid,uuid)',
    'private.agent_project_label(uuid,jsonb,boolean,boolean)',
    'private.execute_agent_actions_with_unbatched_inventory(uuid,uuid,text,jsonb)'
  ] loop
    function_id := signature::regprocedure::oid;
    perform pg_temp.assert_true(not has_function_privilege('anon',function_id,'EXECUTE'),signature||' denies anon execution');
    perform pg_temp.assert_true(not has_function_privilege('authenticated',function_id,'EXECUTE'),signature||' denies authenticated execution');
    perform pg_temp.assert_true(not exists(
      select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
      where p.oid=function_id and acl.grantee=0 and acl.privilege_type='EXECUTE'
    ),signature||' denies PUBLIC execution');
    perform pg_temp.assert_true((select has_function_privilege(p.proowner,p.oid,'EXECUTE') from pg_proc p where p.oid=function_id),signature||' retains owner execution');
  end loop;
end $$;
select 'PASS ACL: helper and all replaced private functions deny PUBLIC/anon/authenticated and retain owner execution' as test;
select count(*) as assertions_passed from pg_temp.assertion_results;
rollback;
