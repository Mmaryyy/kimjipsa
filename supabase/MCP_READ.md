# CAL-18 · CART-01 조회 전용 MCP 운영 절차

## 운영 적용 전 보류

`MCP_READ_ENABLED=false`를 유지한다. 실제 주소를 발급하거나 운영 데이터를 연결하기 전에 아래 운영 SQL 리허설과 격리 환경의 합성 주소 검증을 마친다.

- 12월 29일 사용자는 Vercel 요청 로그와 연결 앱 설정에 주소 원문이 남을 수 있다는 점을 수용했다. Vercel 로그 접근자가 본인뿐이고 Log Drains가 설정되어 있지 않은지 적용 전에 확인한다. 의심되면 해당 주소를 폐기하고 재발급한다. 허용한 두 위치 외의 로그·추적·분석·Sentry·Supabase RPC 기록 또는 외부 공유 설정에서 합성 주소가 발견되면 활성화를 보류한다. 정상·무효·거절·실패·429 요청과 경로·RPC 본문을 확인한다. [Vercel 실제 요청 경로 로그](https://vercel.com/docs/logs/runtime#request-path)
- 합성 데이터에서 두 사용자, 다른 가정, 폐기·탈퇴, 페이지/커서·오류, 두 앱의 URL-only 연결, 직접 REST RPC의 권한 및 공통 한도를 확인한다. PostgREST가 호출자 예외로 거래를 롤백하는 `Prefer: tx=rollback`을 허용하면 카운터를 우회할 수 있으므로 거래 종료 정책도 확인한다. 무효 주소는 DB에 카운터 행을 만들지 않는다. Vercel WAF의 IP 제한은 Supabase 직접 호출에 적용되지 않는다.
- 적용 전 운영 SQL Editor에서 [롤백 시험본](../../kimjipsa-mcp-rehearsal.sql)을 실행한다. 두 실제 사용자 UUID만 바꾸고, DDL 이벤트 트리거가 외부 호출·독립 작업을 하지 않는지 확인한 뒤 시험본의 확인 값을 바꾼다. 공유 DDL 잠금이 필요한 작업이므로 혼잡한 시간에는 실행하지 않는다. 실제 배우자 개인 할 일이 없는 가정의 성공은 그런 행이 존재할 때의 누출까지 입증하지 않는다. 시험본 전체는 단일 `DO`이며, 끝까지 성공하면 의도적으로 `REHEARSAL_OK` 예외가 나와 모두 되돌아간다. SQL Editor에서 이 예외를 눈으로 확인한다. 다른 에러·타임아웃·중단이면 통과가 아니며 적용을 보류한다.
- `DO` 내부에서 `lock_timeout=3s`와 `statement_timeout=20s`를 거래 범위로 요청한다. `lock_timeout`은 잠금 대기마다 적용된다. `statement_timeout`의 타이머는 문장 시작 시 설정되므로 블록 내부에서 설정해도 이미 실행 중인 `DO` 전체를 20초로 제한하지 못한다. 20초 상한이 필수라면 동일한 직접 연결 또는 Session pooler 세션에서 `SET lock_timeout = '3s'; SET statement_timeout = '20s';`를 먼저 완료하고 `SHOW statement_timeout;`으로 확인한 후 같은 세션에서 별도 문장으로 시험본을 실행한다. 시험 후 설정을 RESET하거나 세션을 닫는다. Supabase는 Dashboard·Transaction pooler에서 세션 수준 설정의 지속을 지원하지 않으므로 SQL Editor의 앞선 실행이나 다른 탭의 설정을 신뢰할 수 없다. 프로젝트나 역할의 기본값은 이 시험을 위해 변경하지 않는다. [PostgreSQL 타이머 동작](https://www.postgresql.org/message-id/3812228.1710855629%40sss.pgh.pa.us) · [Supabase 타임아웃](https://supabase.com/docs/guides/database/postgres/timeouts#session-level)

## 적용 · 발급 · 폐기

운영 리허설·격리 인수가 통과하고 적용을 승인한 경우 SQL Editor에서 [적용 마이그레이션](./migrations/20261229000000_mcp_read.sql)을 실행한다. 다음 발급 절차는 운영 공개 보류 조건을 해소한 뒤에만 사용한다.

아래 SQL은 실제 사용자·가정 UUID를 사용자가 넣어, 두 사람에 대해 각각 한 번 실행한다. `pgcrypto`가 `extensions` 스키마에 설치되어 있는지 먼저 확인한다. 쿼리에는 주소 원문을 직접 입력하지 않는다. 해당 멤버십이 없으면 결과가 없고 발급되지 않는다.

```sql
with target as (
  select user_id, family_id from public.memberships
  where user_id = '<USER_UUID>'::uuid and family_id = '<FAMILY_UUID>'::uuid
),
generated as materialized (
  select target.*, encode(extensions.gen_random_bytes(32), 'hex') as secret
  from target
),
saved as (
  insert into private.mcp_read_keys (user_id, family_id, key_hash)
  select user_id, family_id, sha256(convert_to(secret, 'UTF8')) from generated
  on conflict (user_id) do update
  set family_id = excluded.family_id, key_hash = excluded.key_hash,
      revoked_at = null, window_started_at = '-infinity', requests = 0
  returning user_id
)
select generated.secret from generated join saved using (user_id);
```

결과 한 번을 비밀 저장소로 옮기고 신뢰할 수 있는 각 사용자의 개인 커넥터에만 넣는다. 주소 형식은 `https://<김집사-호스트>/api/mcp/<발급된-값>`이고 앱 설정은 인증 없음이다. 결과·클립보드·화면 공유·캡처에 나타난 원문도 비밀로 취급한다. 원문을 다시 조회할 수 없으므로 분실 시 재발급한다. 재발급과 동시에 기존 주소는 무효가 된다.

폐기할 때는 SQL Editor에서 원문 없이 아래 행을 갱신하고 외부 앱 설정도 삭제한다. 전체 중지는 두 주소 폐기 후 기능을 끄고 두 함수의 anon EXECUTE를 회수한다.

```sql
update private.mcp_read_keys
set revoked_at = clock_timestamp()
where user_id = '<USER_UUID>'::uuid;
```

## 기능 제거용 되돌리기 SQL

앱을 비활성화한 후 실행한다. 아래 SQL은 MCP 키와 전용 역할, 두 공개 함수 및 내부 함수, MCP 전용 정책만 제거한다. 기능을 다시 설치해도 이전 주소는 복구되지 않는다. 의존성이 있거나 잠금에 실패하면 전체 거래가 취소된다.

```sql
begin;
set local lock_timeout = '3s';
set local statement_timeout = '20s';
-- BEGIN MCP REMOVAL BODY
drop function public.mcp_list_todos(text, integer, uuid);
drop function public.mcp_list_shopping_items(text, integer, uuid);
drop function private.mcp_read_context(text, integer);
drop policy mcp_read_memberships on public.memberships;
drop policy mcp_read_todos on public.todos;
drop policy mcp_read_cart on public.cart_items;
drop policy mcp_read_units on public.units;
drop table private.mcp_read_keys;

revoke select (user_id, family_id) on public.memberships from kimjipsa_mcp_reader;
revoke select (id, family_id, owner_id, visibility, title, due_on, completed_at)
  on public.todos from kimjipsa_mcp_reader;
revoke select (id, family_id, name, quantity, unit_id, is_checked, purchased_at)
  on public.cart_items from kimjipsa_mcp_reader;
revoke select (id, family_id, name) on public.units from kimjipsa_mcp_reader;
revoke usage on schema public, private from kimjipsa_mcp_reader;
drop role kimjipsa_mcp_reader;
-- END MCP REMOVAL BODY
commit;
```
