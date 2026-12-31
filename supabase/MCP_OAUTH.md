# MCP OAuth 적용과 되돌리기

비밀 주소의 SQL과 플래그는 그대로 유지합니다. OAuth를 켜면 허용된 사용자 두 명이 공유 할 일, 본인 개인 할 일, 미구매 장보기를 조회할 수 있습니다. 일정 도구는 OAuth 주소 `/api/mcp`에서만 제공합니다.

## 일정 조회와 변경 (CAL-01/02/04/05/14, BOT-07/10)

- 기존 OAuth 마이그레이션 다음에 [일정 마이그레이션](migrations/20261230110000_mcp_events.sql)과 [음력 반복 마이그레이션](migrations/20261231000000_lunar_recurrence.sql)을 차례로 같은 DB 소유자로 적용한 뒤 앱을 배포합니다. [합성 데이터 테스트](tests/mcp_events.sql)는 격리된 로컬 DB용입니다. 기존 연결은 일정 접근 권한이 없어 다시 연결하고 동의해야 합니다. 자동 등록 정보는 유지합니다. 일정 변경은 앱의 쓰기 플래그 `MCP_OAUTH_WRITE_ENABLED=true`가 필요하며, 할 일·장보기용 DB 스위치와는 독립적입니다.
- `kimjipsa:read` 및 일정 조회 동의가 있으면 `list_events`로 우리 가정의 공유 일정과 내 개인 일정을 조회합니다. `start`와 `end`는 한국 날짜로 양끝 포함 62일까지입니다. 회차를 펼친 뒤 시작 순으로 기본 100건, 최대 200건을 반환합니다. 두 출력의 합이 256 KiB 안에 들도록 건수를 줄일 수 있습니다. `nextCursor`는 항상 null입니다. 더 보려면 날짜 범위를 줄이세요. 별표를 저장하지 않아 `starred`는 false입니다.
- 등록과 수정에는 추가로 `kimjipsa:events:write`와 변경 동의가 필요합니다. `create_event`의 필수값은 `title`, `start_date`입니다. 기본값은 공유, 첫 카테고리, 당일 종료, 30분 전 알림입니다. 시각이 없으면 종일이며 `all_day: false`로 시간 미정을 지정할 수 있습니다. 시각은 한국 시간 `HH:mm`, 분류는 `category`에 이름을 보냅니다.
- 음력 생신은 `create_event`에 `{"title":"생신","start_date":"2026-12-31","recurrence":"lunar_yearly","lunar_date":"12-29"}`처럼 보냅니다. `start_date`는 첫 회차를 찾는 기준일(양력)입니다. 해당 날짜부터 처음 돌아오는 음력 평달의 월·일로 시작일과 종료일을 함께 옮깁니다. 위 예의 첫 두 회차는 양력 2027-02-05와 2028-01-25입니다. 윤달에는 중복하지 않고 30일이 없으면 29일에 표시합니다. `list_events`는 음력 일정에만 `recurrence`와 `lunar_date`를 함께 반환합니다.
- `update_event`는 조회된 UUID인 `id`와 바꿀 값만 받습니다. 시작일만 옮기면 기존 기간을 유지합니다. 반복 일정은 상세 URL의 `~` 뒤 원래 회차 날짜를 `occurrence_date`로, 변경 범위를 `scope`로 보냅니다. `single`은 이번 회차, `following`은 이번부터 이후 전체입니다. 달력과 마찬가지로 공개 범위 변경은 시리즈 전체에 적용됩니다. 기존 반복을 음력으로 바꾸려면 두 음력 필드를 함께 보내고 `following`을 선택합니다. `start_date`를 생략하면 선택한 원래 회차부터 다음 음력 날짜를 찾습니다. 한 회차만 옮길 때는 두 음력 필드를 생략합니다.
- 연결 앱은 MCP 2026-07-28의 `input_required`와 폼 방식 `elicitation/create`를 지원해야 합니다. 첫 호출은 확인창을 요청합니다. 앱이 같은 인수와 `requestState`로 5분 안에 사용자의 승인 응답을 보내면 연결·구성원·원본 변경 여부를 확인해 한 번 저장합니다. 확인을 지원하지 않거나 사용자가 취소하면 저장하지 않습니다. 도구 인수로 승인을 대신할 수 없습니다. 삭제 도구는 제공하지 않습니다.
- 음력 반복을 되돌릴 때는 [음력 반복 롤백](rollback/20261231000000_lunar_recurrence.sql)을 먼저 적용합니다. 음력 일정이 하나라도 있으면 롤백이 중단됩니다. 이때는 기존 음력 지원 앱과 DB를 유지합니다.
- 일정 도구만 되돌릴 때는 이전 앱 배포로 전환한 뒤 [일정 롤백](rollback/20261230110000_mcp_events.sql)을 적용합니다. 저장된 일정은 유지됩니다. OAuth 전체를 되돌릴 때도 이 롤백을 먼저 실행합니다.

## SQL Editor에서 적용·되돌리기 시험

1. 소모성 복제본이 있으면 먼저 거기에서 시험합니다. 운영 SQL Editor에서는 앱을 사용하지 않는 시간을 정합니다. 기존 비밀 주소 마이그레이션이 적용돼 있어야 합니다. 시험본의 `first_user`, `second_user`에 같은 가정의 실제 두 계정 UUID를 넣고, 각자의 개인 할 일을 최소 한 건씩 앱에서 확인합니다. 필요하면 앱에서만 만들고 시험 뒤 앱에서 지웁니다. SQL로 기존 앱 테이블에 시험 행을 쓰지 않습니다.
2. 아래 여섯 트리거 이름과 이벤트·태그·함수 연결을 [Supabase 공개 정의](https://github.com/supabase/postgres/blob/17.6.1.166/migrations/schema-17.sql) 및 현재 프로젝트의 실제 함수 정의와 대조합니다. 제약·태그 변경, 다른 활성 트리거 또는 HTTP·외부 작업·별도 트랜잭션 호출이 있거나 설명할 수 없는 경우에는 멈춥니다. 기본 여섯 정의를 확인한 뒤에만 `event_triggers_reviewed`를 `true`로 바꿉니다.

   - `issue_graphql_placeholder`, `issue_pg_cron_access`, `issue_pg_graphql_access`, `issue_pg_net_access`, `pgrst_ddl_watch`, `pgrst_drop_watch`.

   ```sql
   select e.evtname, e.evtevent, e.evttags, n.nspname, p.proname,
          pg_catalog.pg_get_functiondef(e.evtfoid) as definition
   from pg_catalog.pg_event_trigger e
   join pg_catalog.pg_proc p on p.oid = e.evtfoid
   join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where e.evtenabled <> 'D'
   order by e.evtname;
   ```

3. DO 안의 3초 `lock_timeout`은 **각 잠금을 얻기까지의 대기**에 적용합니다. 얻은 잠금의 유지 시간이나 DO 전체 실행 시간에는 적용되지 않습니다. FK 생성 중 `public.users`와 `public.families`의 쓰기가 수초간, 실행이 길면 더 오래 막힐 수 있습니다. 전체 실행을 제한하려면 DO 실행 **전**에 같은 DB 연결에서 `SET statement_timeout = '20s'`를 실행하고 `SHOW statement_timeout`으로 확인한 다음 별도 문장으로 DO를 실행합니다. SQL Editor의 실행 간 연결 유지나 서비스 자체 제한을 확인할 수 없다면 20초 상한을 전제로 실행하지 마세요. 시간이 제한된 실행이 필요하면 소모성 복제본 또는 확인 가능한 전용 연결을 사용하세요. [PostgreSQL 시간 제한](https://www.postgresql.org/docs/current/runtime-config-client.html)
4. `supabase/rehearsal/20261229100000_mcp_oauth.sql` 전체를 명시적 거래 없이 한 문장으로 실행합니다. 설치·두 계정의 읽기 경계·권한·해제 불변성·되돌리기 확인 후 마지막 **`REHEARSAL_OK`** 예외가 발생해야 합니다. 다른 오류가 나오면 실패이며 운영 적용을 멈춥니다. 결과에 할 일·사용자 UUID·키는 출력되지 않습니다. 권한 위반은 객체 이름만 표시합니다.
5. DO의 최종 예외는 DB 변경을 되돌립니다. 본문은 앱 테이블 쓰기, 시퀀스 변경, 외부 호출을 수행하지 않습니다. 별도의 외부 작업, 로그, 다른 트랜잭션에서 처리된 일은 DO가 되돌리지 못합니다. [DO 문](https://www.postgresql.org/docs/current/sql-do.html)

### 시험의 역할 전환

운영에서 보고된 `42501: permission denied for function list_todos`는 실제 호출 역할에만 실행 권한을 부여한 함수를 SQL Editor의 `postgres`가 직접 호출한 데서 발생했습니다. 조회 함수 소유자는 `kimjipsa_mcp_reader`이고, Supabase `postgres`는 슈퍼유저 권한으로 EXECUTE를 생략할 수 없습니다. [Supabase 슈퍼유저 제한](https://supabase.com/docs/guides/database/postgres/roles-superuser)

- 최신 시험본은 기존 권한 검사 통과 후에만 필요에 따라 현재 세션 사용자에게 `SET TRUE, INHERIT FALSE` 멤버십을 추가합니다. PostgreSQL 16+에서 일반 역할 생성에 필요한 `CREATEROLE`과 생성자가 자동으로 받는 `ADMIN`은 역할 전환에 필요한 `SET`과 별개입니다. Supabase에서 추가 멤버십을 거부하거나 `SET` 권한이 확인되지 않으면 시험이 중단됩니다. 적용 SQL에는 시험용 멤버십이나 함수 EXECUTE 권한을 추가하지 않았습니다. [PostgreSQL 역할 생성자 권한](https://www.postgresql.org/docs/17/role-attributes.html) · [GRANT 역할 옵션](https://www.postgresql.org/docs/17/sql-grant.html)
- 최초 실행 역할로 허용 사용자·가짜 연결을 넣고 비교용 결과를 계산합니다. 각 계정의 실제 조회, 비공개 커서, 연결 해제 UPDATE와 해제 불변성 검사는 `kimjipsa_mcp_oauth`로 전환하고 유효 역할을 확인한 뒤 실행합니다. `SET LOCAL ROLE NONE`으로 원래 세션 역할을 복구한 뒤 ACL 검사와 되돌리기를 수행합니다. 되돌리기에는 설치 때 만들어진 스키마·테이블의 소유권과 새 로그인 역할을 삭제할 권한이 필요합니다. 함수 DROP 경로도 PostgreSQL 17 소스에서 해당 스키마의 소유자를 허용합니다. 역할 전환과 시험 데이터는 DO 종료 예외로 함께 되돌아갑니다. [PostgreSQL SET ROLE](https://www.postgresql.org/docs/17/sql-set-role.html) · [DROP ROLE](https://www.postgresql.org/docs/17/sql-droprole.html) · [PostgreSQL 17 DROP 소유권 검사](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/commands/dropcmds.c#L92-L98)

시험에는 저장소의 최신 [단일 DO 시험본](rehearsal/20261229100000_mcp_oauth.sql)을 사용하세요. 예전에 내려받은 외부 복사본에는 역할 전환 수정이 빠져 있을 수 있습니다. 역할 전환은 실제 OAuth DB 비밀번호·풀러 로그인 검증과 별개입니다.

## 시험이 확장 객체의 권한에서 멈추는 경우

[읽기 전용 카탈로그 확인 SQL](diagnostics/mcp_oauth_net_privileges.sql) 전체를 SQL Editor에서 실행합니다. 이 쿼리는 카탈로그와 권한 함수만 읽습니다. 앱 데이터, 키, 큐 내용은 조회하지 않습니다.

- `oauth_role_exists = false`이면 롤백 뒤 역할이 없는 상태입니다. `oauth_schema_usage`, `oauth_effective_object_acl`, `oauth_named_access` 등 역할 기준 결과는 NULL입니다. `public_schema_acl`, `public_object_acl`, `public_column_acl`은 역할이 없어도 PUBLIC 권한을 보여줍니다. 두 PUBLIC ACL에 각각 스키마 USAGE와 객체 권한이 있으면 새 로그인 역할도 두 권한을 받습니다. 시퀀스 PUBLIC ACL에 USAGE·SELECT·UPDATE 중 하나가 있으면 스키마 USAGE 없이도 OID를 받는 내장 연산 경로를 권한 검사에서 차단합니다.
- 역할이 있다면 `oauth_member_roles`는 역할 멤버십을, `oauth_schema_usage`와 `oauth_effective_object_acl`은 해당 로그인 역할의 유효 권한을 보여줍니다. `oauth_named_access`는 스키마 USAGE와 객체 권한이 모두 있는 경우입니다. `http_*` 행의 `EXECUTE`는 이름으로 호출할 권한을 뜻합니다. 함수 내부 의존 권한이나 실행 결과는 이 조회로 확인하지 않습니다.
- 운영에서 전달받은 결과는 pg_net `0.20.4`이며, 롤백 뒤 OAuth 역할은 없었습니다. `PUBLIC`에 `net` USAGE, 두 테이블의 전체 권한, 시퀀스의 SELECT·UPDATE·USAGE, 네 invoker 함수의 EXECUTE가 있었습니다. 새 로그인 역할도 이 PUBLIC 권한을 받습니다. [pg_net 0.20.4 설치 SQL](https://github.com/supabase/pg_net/blob/v0.20.4/sql/pg_net.sql)
- DO에서 승인된 예외는 다음 객체로 한정됩니다. 같은 이름의 다른 종류, 다른 함수 인자 타입, 해당 확장에 소속되지 않은 객체는 검사에 걸립니다. 다른 유효 권한·스키마 CREATE·역할 멤버십 위반이 나오면 OAuth를 끈 상태로 두세요. 이 SQL은 확장 객체의 정의와 ACL을 변경하지 않습니다. [확장 멤버십 카탈로그](https://www.postgresql.org/docs/current/catalog-pg-depend.html)
  - **pg_net 0.20.4**: 일반 테이블 `net._http_response`, `net.http_request_queue`; 시퀀스 `net.http_request_queue_id_seq`; invoker 함수 `net.http_get(text,jsonb,jsonb,integer)`, `net.http_post(text,jsonb,jsonb,jsonb,integer)`, `net.http_delete(text,jsonb,jsonb,integer,jsonb)`, `net.http_collect_response(bigint,boolean)`, `net._await_response(bigint)`, `net._encode_url_with_params_array(text,text[])`, `net._http_collect_response(bigint,boolean)`, `net._urlencode_string(varchar)`, `net.check_worker_is_up()`, `net.wait_until_running()`, `net.wake()`, `net.worker_restart()`. [pg_net 0.20.4 SQL](https://github.com/supabase/pg_net/blob/v0.20.4/sql/pg_net.sql)
  - **pg_cron**: `cron.jobid_seq`와 `cron.runid_seq` 시퀀스만 해당합니다. [pg_cron 작업 ID 정의](https://github.com/citusdata/pg_cron/blob/v1.6.7/pg_cron.sql) · [실행 기록 ID 정의](https://github.com/citusdata/pg_cron/blob/v1.6.7/pg_cron--1.2--1.3.sql)

## 수용한 위험과 자격증명 관리

- 이 예외로 MCP 전용 DB 로그인은 PUBLIC을 통해 대기열과 응답 테이블을 읽고 변경하며, 시퀀스와 위의 함수에 접근할 수 있습니다. DB 로그인 자격증명이 유출되거나 해당 로그인으로 SQL을 실행할 수 있으면 대기열 변조와 외부 요청 등록이 가능합니다. 실제 발송은 커밋, 워커 상태, 네트워크 정책에 따릅니다. [pg_net 워커](https://github.com/supabase/pg_net/blob/v0.20.4/src/worker.c)
- 저장소의 알림과 집사 정리 스케줄은 Vault의 `cron_secret` 복호화 값을 `x-cron-secret` 요청 헤더에 담아 pg_net에 넘깁니다. 이 버전의 pg_net은 헤더 JSON을 `net.http_request_queue.headers`에 저장합니다. 앱의 알림 경로는 이 헤더를 서버의 `CRON_SECRET`과 비교합니다. 따라서 기존 예약 작업이 저장소 정의대로 동작하면 처리 대기 중인 행에 비밀 원문이 들어갈 수 있고, 대기열 읽기 권한이 있으면 이를 볼 수 있습니다. 운영 예약 작업의 실제 설치 상태와 현재 큐·로그의 값은 확인하지 않았습니다. [알림 스케줄](migrations/20261021010000_web_push.sql#L150) · [집사 정리 스케줄](migrations/20261104000000_family_agent.sql#L532) · [알림 인증 코드](../src/app/api/cron-notifications-route.ts#L13) · [pg_net POST 대기열 저장](https://github.com/supabase/pg_net/blob/v0.20.4/sql/pg_net.sql#L190-L202)
- 추가 예외로 예약 작업 ID와 실행 기록 ID의 시퀀스에 접근할 수 있습니다. 실제 ACL이 시퀀스 상태 변경까지 허용하면 신규 예약 또는 실행 기록에서 ID 충돌이나 발급 실패가 생길 수 있습니다. `net.wake()`는 커밋 뒤 대기 중인 요청의 처리를 깨우고, `net.worker_restart()`는 재시작을 요청하므로 알림·집사 정리가 지연되거나 일시 중단될 수 있습니다. 이상이 의심되면 아래 자격증명 차단 절차를 먼저 수행하고 운영 담당자가 예약 등록, 실행 기록, 알림·집사 정리의 복구를 확인합니다. [PostgreSQL 시퀀스 권한](https://www.postgresql.org/docs/current/functions-sequence.html) · [pg_net 0.20.4 워커](https://github.com/supabase/pg_net/blob/v0.20.4/src/worker.c)
- MCP DB 로그인 비밀번호는 다른 곳에 쓰지 않는 길고 무작위인 값으로 발급하고, 연결 문자열은 서버 전용 Vercel 환경 변수에만 보관합니다. 유출이 의심되면 OAuth를 끄고 관리자가 전용 역할의 로그인 권한을 비활성화하며 기존 연결도 종료합니다. 새 DB 비밀번호와 Vault의 `cron_secret`, 앱 서버의 `CRON_SECRET`을 함께 교체하고 알림·집사 정리가 정상인지 확인한 뒤 OAuth 재개 여부를 결정합니다. 큐나 로그의 원문을 확인용으로 출력하지 않습니다. [PostgreSQL 역할](https://www.postgresql.org/docs/current/sql-alterrole.html)

## 운영 시험 재실행 순서

1. OAuth를 끄고 기존 비밀 주소 함수 두 개가 설치되어 있는지, 새 OAuth 역할·스키마가 없는지 확인합니다. 두 자리에는 서로 다른 실제 사용자 UUID를 넣습니다. 두 사용자와 가정 행이 있고, 둘 다 같은 가정의 현재 구성원이며 각자 소유한 `private` 할 일이 그 가정에 한 건 이상 있어야 합니다. 없으면 앱에서만 준비합니다. 미구매 장보기가 없어도 빈 목록으로 시험합니다.
2. 확인 SQL로 pg_net 버전·공개 권한을 확인하고, 위의 함수 정의 대조가 끝났을 때만 `event_triggers_reviewed`를 켭니다. 앱 미사용 시간에 최신 시험본 전체를 붙여넣습니다. 3초는 잠금마다 기다리는 한도입니다. 20초 문장 상한은 DO 시작 전에 **같은 연결**에 설정·확인된 경우에만 적용되므로 SQL Editor에서 연결 재사용이 불명확하면 상한이 있다고 가정하지 않습니다.
3. DO 끝에는 **`REHEARSAL_OK`** 예외와 롤백이 예상됩니다. 권한 검사 뒤의 두 계정 읽기·비공개 커서·해제 불변성·기존 함수 권한·되돌리기 검사 중 다른 오류가 나거나 마지막 오류를 확인하지 못하면 적용을 멈춥니다. 시험 성공 뒤 별도 승인에 따라 운영 적용을 진행합니다.

## 격리 실제 연결 뒤 운영 적용

1. `supabase/migrations/20261229100000_mcp_oauth.sql`의 단일 DO를 적용합니다. `pg_catalog`와 `information_schema`를 제외한 스키마에서 역할의 예상 밖 권한이 확인되면 객체 이름을 보고 멈춥니다. 기존 역할이나 PUBLIC 권한을 임의로 고치지 않습니다.
2. 관리자만 다음 표에 기존 사용자 UUID 정확히 두 개를 넣습니다. 계정 ID는 서버 환경의 목록과 일치해야 합니다.

   ```sql
   insert into mcp_oauth_private.allowed_users (user_id)
   values ('<first-user-uuid>'), ('<second-user-uuid>');
   ```

3. 승인된 보안 연결에서 대화형 psql의 `\password kimjipsa_mcp_oauth`로 로그인 비밀번호를 설정합니다. 비밀번호를 SQL Editor 문장이나 로그에 넣지 않습니다. Vercel에서 프로젝트가 지원하는 TLS 검증 연결 문자열과 제한된 연결 수를 사용합니다. DB 연결 사용자는 `kimjipsa_mcp_oauth` 전용입니다. Supabase Dashboard → Database Settings → SSL Configuration에서 CA 인증서를 내려받아 PEM 전체를 Vercel의 서버 전용 `MCP_OAUTH_DATABASE_CA`에 넣고 공식 DB 또는 풀러 호스트를 연결 문자열에 지정합니다. [Supabase SSL](https://supabase.com/docs/guides/platform/ssl-enforcement) [PostgreSQL psql](https://www.postgresql.org/docs/current/app-psql.html)

| 서버 환경 변수           | 값의 형식                                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `MCP_OAUTH_ENABLED`      | 처음에는 `false`, 격리 검사 시에만 `true`                                                                                                                                |
| `MCP_OAUTH_ORIGIN`       | 고정 공개 HTTPS origin. 뒤에 경로 없음                                                                                                                                   |
| `MCP_OAUTH_USERS`        | 기존 사용자 UUID 두 개, 소문자, 쉼표로 구분                                                                                                                              |
| `MCP_OAUTH_DATABASE_URL` | 제한된 로그인 TLS 접속 문자열                                                                                                                                            |
| `MCP_OAUTH_DATABASE_CA`  | Supabase 프로젝트의 DB CA 인증서 원문 PEM 전체                                                                                                                           |
| `MCP_OAUTH_COOKIE_KEY`   | 길이 43자 이상인 고정 무작위 비밀                                                                                                                                        |
| `MCP_OAUTH_STORAGE_KEY`  | 고정 32바이트 무작위 키의 base64 표현                                                                                                                                    |
| `MCP_OAUTH_JWKS`         | 고정 RSA 개인 서명 키가 들어 있는 JWKS JSON                                                                                                                              |
| `MCP_OAUTH_CLIENTS`      | `claude`, `chatgpt` 각각 `client_id`, `redirect_uri`, 선택 사항. 기존 연결을 이전하는 동안 유지합니다. `client_secret`과 `client_secret_method`는 기존 설정을 사용합니다 |

4. 승인된 격리 프로젝트에서 Supabase의 Auth redirect 허용 목록에 기존 콜백과 MCP 복귀용 `/auth/callback?mcp=1`의 정확한 배포 URL이 수락되는지 확인합니다. 사용자 승인으로 **꺼진 채 먼저 배포**합니다. Vercel 환경 변수 변경을 적용하는 새 배포로 격리 환경에서 켠 뒤 보호 리소스와 OAuth 발견 문서, 공개 HTTPS issuer·endpoint, TLS·쿠키·로그 정제, Google·Kakao 콜백, Claude·ChatGPT 자동 및 기존 고정 등록·토큰 인증 방식, 멤버십·타인의 개인 할 일·페이지 누출, 원자적 교환과 갱신 경쟁·재사용, 갱신 직후 이전 refresh token으로 재시도했을 때 grant가 해제되는지와 재연결, 90일 만료·연결 해제를 확인합니다. 인증 코드·토큰·비밀 값은 로그에서 검사할 때도 운영 값 대신 격리 값만 사용합니다. 독립된 연결로 SQL 접근 권한을 확인하고, **실제 격리 Vercel 함수가 CA·호스트를 검증하여 DB 연결에 성공하는지** 확인합니다. 인증서 오류를 우회하지 않습니다.
5. 운영에서 두 계정이 실제로 조회되기 전에는 기존 비밀 주소를 유지합니다. 기존 키 철회와 anon EXECUTE 회수, 나중의 옛 객체 DROP은 별도 승인된 전환입니다. 이전 기능의 전체 제거 SQL은 공유 조회 역할도 지우므로 혼용하지 않습니다.

## 자동 등록과 전환

- Claude에서 원격 사용자 지정 커넥터를 추가하고 OAuth → 자동 등록(DCR)을 선택합니다. ChatGPT 웹에서 사용자 지정 MCP 서버를 추가하고 OAuth/DCR을 선택합니다. 둘 다 김집사 연결 화면에 표시된 `/api/mcp` 전체 주소를 한 번 붙여넣고, 김집사에서 로그인하고 표시된 권한을 확인해 승인합니다. 워크스페이스의 개설 권한과 앱 설정에 따라 메뉴가 달라집니다. [Claude 커넥터 추가](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) · [ChatGPT 플러그인 추가](https://developers.openai.com/api/docs/guides/custom-mcp-server)
- 발급 서버 발견 문서가 `POST /api/mcp-oauth/reg`를 광고합니다. 등록마다 콜백 하나를 받습니다. Claude는 `https://claude.ai/api/mcp/auth_callback`, ChatGPT는 RFC 9207을 지원할 때 쓰는 `https://chatgpt.com/connector_platform_oauth_redirect`만 정확히 일치해야 합니다. Claude Code의 로컬 콜백과 ChatGPT의 연결별 콜백은 자동 등록으로 받지 않습니다. ChatGPT가 안정 콜백 대신 연결별 주소를 요구하면 자동 등록을 중단하고 실제 설정 화면에서 정확한 URL 및 RFC 9207 조건을 확인합니다. [Claude 콜백](https://claude.com/docs/connectors/building/authentication#callback-urls) · [OpenAI 콜백 및 발급자 확인](https://developers.openai.com/plugins/build/auth#protect-callbacks-with-issuer-identification)
- 등록에는 김집사 데이터 접근 권한이 없습니다. 동의 화면의 앱 이름은 등록 신청의 이름 대신 등록된 콜백으로 정합니다. 그 이름은 반환 목적지를 표시합니다. 실제 등록 요청의 발신자는 증명하지 않습니다. 두 계정 허용 목록, 가정 멤버십, 별도 동의, 코드와 S256 PKCE, MCP 대상과 읽기 범위 확인을 기존대로 적용합니다. CIMD·외부 메타데이터 조회 없이 등록합니다. 읽기와 갱신 용도의 `offline_access`만 등록 정보에 저장합니다. 일정·할 일·장보기 변경은 허용된 리소스 범위와 개별 연결 동의로 제한합니다. 등록 관리는 공개하지 않습니다. [MCP 인증 사양](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- 등록 한도는 Vercel IP당 분당 6회, 전체 하루 30회입니다. 정책에서 거절하는 등록 요청도 한도를 사용할 수 있어 남용이 있으면 새 등록이 일시 중단될 수 있습니다. 이미 등록된 연결은 별도 한도를 사용합니다. 등록 레코드는 기존 암호화 테이블의 `Client`로 180일 저장하며 다음 성공 등록 시 만료된 등록 레코드를 정리합니다. 접근 토큰 최대 5분과 연결 허용 최대 90일을 유지합니다. 등록 만료가 먼저 오면 그때부터 새 토큰 발급·갱신이 멈추며 커넥터를 다시 등록해야 합니다. 앱 연결 해제는 해당 승인과 토큰을 철회합니다. 같은 등록으로 새 연결을 만들려면 다시 로그인 세션 확인과 동의를 거칩니다.
- **ChatGPT 출시 관문**. 현재 라이브러리의 발견 문서에 `openid`가 남지만 김집사의 등록과 발급은 위 세 범위로 제한합니다. OpenAI 문서상 ChatGPT는 광고된 OIDC 범위를 기본 요청하므로 `openid`를 보내면 현재 정책으로 연결할 수 없습니다. 격리 환경에서 실제 요청 범위를 확인하고, 문제가 재현되면 ChatGPT 안내·전환을 보류합니다. 이 경우 지원되는 방식으로 OAuth 발견 문서의 범위를 정확히 광고할 수 있는지 먼저 검토합니다. ID 토큰이나 새 범위를 허용하는 변경은 별도 결정이 필요합니다. [OpenAI OIDC 범위](https://developers.openai.com/plugins/build/auth#oidc-scopes)
- 자동 등록 자체에는 추가 SQL이 없습니다. 일정 도구에는 위의 별도 마이그레이션이 필요합니다. 초기 이전에는 `MCP_OAUTH_CLIENTS`를 그대로 보존합니다. 승인된 격리 배포에서 Claude·ChatGPT 각각 자동 등록, 동의 한 번, 올바른 콜백과 success/error의 `iss`, 코드 교환, 조회, 별도 실행의 갱신과 해제를 확인합니다. 기존 고정 연결도 같은 배포에서 확인합니다. 운영 두 사용자 전환 검증 뒤 각 사용자가 기존 고정 연결을 김집사에서 해제하고, 고정 연결을 더 쓰지 않을 때에만 `MCP_OAUTH_CLIENTS`를 제거합니다. 신규 등록을 중단해야 하면 현재 동의 수정은 유지하고 DCR이 꺼진 배포로 전환하거나 OAuth를 끕니다. 기존 비밀 주소 제거는 별도 승인 순서를 따릅니다.

## OAuth 되돌리기

OAuth 플래그를 끈 배포를 적용하고 해당 DB 로그인 연결을 종료한 뒤 `supabase/rollback/20261229100000_mcp_oauth.sql`을 실행합니다. OAuth 연결·토큰·설정 데이터가 제거됩니다. 기존 비밀 주소 데이터와 권한, 기존 읽기 함수 역할은 남습니다. OAuth 관련 비밀 설정을 제거하고 기존 앱 배포를 확인합니다. 이미 연결 앱에 전달된 내용은 회수할 수 없습니다.

영속 DB에서 실제 동작 및 SQL Editor 실행은 이번 구현에서 확인하지 않았습니다. 정상 토큰 발급 한도는 등록 방식과 관계없이 client별로 적용하고 실패 요청은 별도 IP 한도에 넣습니다. 승인·동의·Bearer 조회도 IP 한도를 적용합니다. Vercel이 덮어쓴 단일 IP만 사용하며, 제공되지 않거나 잘못된 경우는 별도 공통 버킷을 사용합니다. 실제 배포에서 IP 헤더의 신뢰 조건을 확인합니다. [Vercel 요청 헤더](https://vercel.com/docs/headers/request-headers) OAuth 코드 및 토큰 원문이 Vercel 요청 로그 등에 남지 않는지는 별도의 격리 검증 사항입니다.
