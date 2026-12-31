-- CAL-01/02/04/05/14, BOT-07/10. Local DB only. All fixtures roll back.
begin;
do $$
declare
  author uuid := gen_random_uuid();
  partner uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  household uuid := gen_random_uuid();
  other_household uuid := gen_random_uuid();
  family_category uuid;
  other_category uuid;
  shared_id uuid;
  private_id uuid;
  lunar_id uuid;
  partner_id uuid;
  foreign_id uuid;
  pending uuid;
  result jsonb;
  draft jsonb := '{"title":"휴가","start_date":"2026-12-30","end_date":"2027-01-02","visibility":"private","memo":"장문 본문","place":"장소 원문"}';
  patch jsonb;
begin
  insert into auth.users(id) values (author), (partner), (outsider);
  insert into public.users(id, provider, provider_user_id, display_name, terms_accepted_at, privacy_accepted_at, terms_version)
    values (author,'google',author::text,'작성자',now(),now(),'test'),
           (partner,'google',partner::text,'배우자',now(),now(),'test'),
           (outsider,'google',outsider::text,'다른가정',now(),now(),'test');
  insert into public.families(id,name) values (household,'일정 가정'),(other_household,'다른 가정');
  insert into public.memberships(user_id,family_id,role)
    values (author,household,'admin'),(partner,household,'member'),(outsider,other_household,'admin');
  select id into family_category from public.event_categories where family_id=household limit 1;
  select id into other_category from public.event_categories where family_id=other_household limit 1;
  insert into mcp_oauth_private.allowed_users values(author),(partner);
  insert into mcp_oauth_private.connections(id,user_id,family_id,client_id,event_access)
    values ('author',author,household,'fixture','write'),('partner',partner,household,'fixture','write'),
      ('old',author,household,'fixture','none'),('read',author,household,'fixture','read');
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  foreign_id := public.save_event(null,'다른 가정 일정','','',other_category,'shared','2026-12-30','2026-12-30',null,null,true);
  perform set_config('request.jwt.claim.sub', partner::text, true);
  shared_id := public.save_event(null,'공유','','',family_category,'shared','2026-12-29','2026-12-30','14:00','15:00',false);
  partner_id := public.save_event(null,'배우자 비공개','','',family_category,'private','2026-12-30','2026-12-30',null,null,true,event_recurrence=>'weekly');
  perform public.save_event(partner_id,'배우자 예외','','',family_category,'private','2026-12-30','2026-12-30',null,null,true,
    event_recurrence=>'weekly', occurrence_date=>'2027-01-06', edit_scope=>'single');
  perform set_config('request.jwt.claim.sub','',true);

  set local role kimjipsa_mcp_oauth;
  if has_any_column_privilege(current_user, 'public.events', 'select,insert,update')
    or has_any_column_privilege(current_user, 'mcp_oauth_private.event_confirmations', 'select,insert,update')
    or has_column_privilege('kimjipsa_mcp_reader', 'public.event_details', 'memo', 'select') then
    raise exception 'OAuth login can bypass event tools or reader can read memo';
  end if;
  if mcp_oauth_private.list_events('old',author,'2026-12-30','2026-12-30')->>'status' <> 'consent_required'
    or mcp_oauth_private.list_events('partner',author,'2026-12-30','2026-12-30')->>'status' <> 'denied'
    or mcp_oauth_private.change_event('read',author,draft,null,null)->>'status' <> 'consent_required'
    or mcp_oauth_private.change_event('author',author,draft,null,true)->>'status' <> 'invalid' then
    raise exception 'Unexpected scope or missing-confirmation acceptance';
  end if;
  if mcp_oauth_private.change_event('author',author,draft || '{"end_date":"2026-12-29"}',null,null)->>'status'
      is distinct from 'invalid'
    or mcp_oauth_private.change_event('author',author,draft || '{"all_day":true,"start_time":"10:00"}',null,null)->>'status' is distinct from 'invalid'
    or mcp_oauth_private.change_event('author',author,draft || '{"end_date":"2026-12-30","start_time":"10:00","end_time":"09:00"}',null,null)->>'status' is distinct from 'invalid'
    or mcp_oauth_private.list_events('read',author,'2026-12-01','2027-02-01')->>'status' is distinct from 'invalid' then
    raise exception 'Invalid event dates or range accepted';
  end if;
  result := mcp_oauth_private.list_events('read',author,'2026-12-01','2026-12-05');
  if result->'records' is distinct from '[]'::jsonb or result->'exceptions' is distinct from '[]'::jsonb then
    raise exception 'Empty range';
  end if;
  result := mcp_oauth_private.change_event('author',author,draft,null,null);
  pending := (result->>'confirmation')::uuid;
  if result->>'status' <> 'pending' or result::text like '%장문 본문%' then raise exception 'Preview failed'; end if;
  result := mcp_oauth_private.list_events('author',author,'2026-12-30','2026-12-30');
  if jsonb_array_length(result->'records') <> 1 or result->'records'->0->>'id' <> shared_id::text
    or result->'exceptions' <> '[]'::jsonb or result::text ~ '배우자|다른 가정|휴가' then
    raise exception 'SCN-CAL-4 unauthorized data or unconfirmed event returned';
  end if;
  if mcp_oauth_private.change_event('partner',partner,draft,pending,true)->>'status' <> 'conflict' then
    raise exception 'Approval reused by another connection';
  end if;
  result := mcp_oauth_private.change_event('author',author,draft,pending,true);
  private_id := (result->>'id')::uuid;
  if private_id is null or mcp_oauth_private.change_event('author',author,draft,pending,true)->>'status' <> 'conflict' then
    raise exception 'BOT-07 failed to save exactly once';
  end if;
  result := mcp_oauth_private.list_events('author',author,'2026-12-30','2026-12-30');
  if jsonb_array_length(result->'records') <> 2 or result::text not like '%휴가%' or result::text ~ '배우자|장문 본문|장소 원문' then
    raise exception 'SCN-CAL-2 author visibility';
  end if;
  result := mcp_oauth_private.list_events('partner',partner,'2026-12-30','2026-12-30');
  if jsonb_array_length(result->'records') <> 2 or result::text like '%휴가%' or result::text not like '%배우자 예외%' then
    raise exception 'SCN-CAL-4 spouse visibility';
  end if;
  if mcp_oauth_private.change_event('partner',partner,jsonb_build_object('id',private_id,'title','수정'),null,null)->>'status' <> 'denied'
    or mcp_oauth_private.change_event('author',author,jsonb_build_object('id',foreign_id,'title','수정'),null,null)->>'status' <> 'denied'
    or mcp_oauth_private.change_event('author',author,jsonb_build_object('id',shared_id,'visibility','private'),null,null)->>'status' <> 'denied' then
    raise exception 'SCN-CAL-3 unauthorized update';
  end if;
  patch := jsonb_build_object('id',private_id,'start_date','2027-01-01');
  pending := (mcp_oauth_private.change_event('author',author,patch,null,null)->>'confirmation')::uuid;
  if mcp_oauth_private.change_event('author',author,patch,pending,false)->>'status' <> 'cancelled'
    or mcp_oauth_private.change_event('author',author,patch,pending,true)->>'status' <> 'conflict' then
    raise exception 'Cancelled confirmation reused';
  end if;
  pending := (mcp_oauth_private.change_event('author',author,patch,null,null)->>'confirmation')::uuid;
  if mcp_oauth_private.change_event('author',author,patch || '{"title":"변조"}',pending,true)->>'status' <> 'conflict' then
    raise exception 'Approval changed after preview';
  end if;
  pending := (mcp_oauth_private.change_event('author',author,patch,null,null)->>'confirmation')::uuid;
  reset role;
  update public.event_details set title='수정됨' where event_id=private_id;
  set local role kimjipsa_mcp_oauth;
  if mcp_oauth_private.change_event('author',author,patch,pending,true)->>'status' <> 'conflict' then
    raise exception 'Stale revision accepted';
  end if;
  pending := (mcp_oauth_private.change_event('author',author,patch,null,null)->>'confirmation')::uuid;
  if mcp_oauth_private.change_event('author',author,patch,pending,true)->>'status' <> 'saved' then
    raise exception 'Update failed';
  end if;
  patch := jsonb_build_object('id',partner_id,'occurrence_date','2027-01-06','scope','single','title','이번만');
  pending := (mcp_oauth_private.change_event('partner',partner,patch,null,null)->>'confirmation')::uuid;
  result := mcp_oauth_private.change_event('partner',partner,patch,pending,true);
  if result->>'occurrence_date' is distinct from '2027-01-06' then raise exception 'CAL-14 occurrence update failed'; end if;
  reset role;
  if not exists (select from public.events e join public.event_details d on d.event_id=e.id
    where e.id=private_id and e.start_date='2027-01-01' and e.end_date='2027-01-04' and e.owner_id=author
      and d.title='수정됨' and d.memo='장문 본문' and d.place='장소 원문') then
    raise exception 'Unspecified values or duration changed';
  end if;
  if not exists (select from public.event_exception_details d where d.event_id=partner_id
      and d.original_date='2027-01-06' and d.title='이번만') then raise exception 'Missing exception'; end if;
  set local role kimjipsa_mcp_oauth;
  -- CAL-14. Keep the nominal lunar day, but address the series by actual solar occurrences.
  patch := '{"title":"음력 생일","visibility":"private","start_date":"2027-02-05","recurrence":"lunar_yearly:12-29"}';
  if mcp_oauth_private.change_event('author',author,patch || '{"start_date":"2027-02-06"}',null,null)->>'status' is distinct from 'invalid'
    or mcp_oauth_private.change_event('author',author,patch || '{"recurrence":"lunar_yearly:12-31"}',null,null)->>'status' is distinct from 'invalid' then
    raise exception 'CAL-14 invalid lunar date accepted';
  end if;
  pending := (mcp_oauth_private.change_event('author',author,patch,null,null)->>'confirmation')::uuid;
  lunar_id := (mcp_oauth_private.change_event('author',author,patch,pending,true)->>'id')::uuid;
  if lunar_id is null or mcp_oauth_private.list_events('partner',partner,'2028-01-25','2028-01-25')::text like '%음력 생일%' then
    raise exception 'CAL-14 / SCN-CAL-4 private lunar birthday';
  end if;
  patch := jsonb_build_object('id',lunar_id,'scope','single','occurrence_date','2028-01-25','start_date','2028-01-26');
  if mcp_oauth_private.change_event('author',author,patch || '{"occurrence_date":"2028-02-05"}',null,null)->>'status' is distinct from 'invalid' then
    raise exception 'CAL-14 Gregorian anniversary mistaken for a lunar occurrence';
  end if;
  pending := (mcp_oauth_private.change_event('author',author,patch,null,null)->>'confirmation')::uuid;
  if mcp_oauth_private.change_event('author',author,patch,pending,true)->>'occurrence_date' is distinct from '2028-01-25' then
    raise exception 'CAL-14 lunar single edit';
  end if;
  reset role;
  if not private.is_lunar_occurrence('lunar_yearly:01-30','2027-03-07')
    or not private.is_lunar_occurrence('lunar_yearly:01-30','2029-03-14')
    or private.is_lunar_occurrence('lunar_yearly:05-04','2028-06-26')
    or not private.is_lunar_occurrence('lunar_yearly:05-04','2028-05-27') then
    raise exception 'CAL-14 leap month or 30th day mismatch';
  end if;
  perform set_config('request.jwt.claim.sub',author::text,true);
  perform public.delete_event(lunar_id,'2029-02-12','single');
  if not exists (select from public.event_exceptions where event_id=lunar_id and original_date='2029-02-12' and cancelled)
    or not exists (select from public.event_exceptions where event_id=lunar_id and original_date='2028-01-25' and start_date='2028-01-26') then
    raise exception 'CAL-14 lost lunar exception';
  end if;
  perform set_config('request.jwt.claim.sub','',true);
  set local role kimjipsa_mcp_oauth;
  pending := (mcp_oauth_private.change_event('author',author,draft,null,null)->>'confirmation')::uuid;
  reset role;
  update mcp_oauth_private.event_confirmations set expires_at = now() - interval '1 second' where id = pending;
  set local role kimjipsa_mcp_oauth;
  if mcp_oauth_private.change_event('author',author,draft,pending,true)->>'status' is distinct from 'conflict' then
    raise exception 'Expired confirmation reused';
  end if;
  pending := (mcp_oauth_private.change_event('author',author,draft,null,null)->>'confirmation')::uuid;
  update mcp_oauth_private.connections set revoked_at = now() where id = 'author';
  if mcp_oauth_private.change_event('author',author,draft,pending,true)->>'status' is distinct from 'denied'
    or mcp_oauth_private.list_events('author',author,'2026-12-01','2026-12-31')->>'status' is distinct from 'denied' then
    raise exception 'Revoked grant accepted';
  end if;
  reset role;
end;
$$;
rollback;
