# MCP OAuth 적용과 되돌리기

현재 비밀 주소의 SQL과 플래그는 그대로 유지합니다. OAuth를 켜면 기존 사용자 두 명만 Claude·ChatGPT에서 공유 할 일, 본인 개인 할 일, 미구매 장보기를 조회할 수 있습니다. 쓰기 도구는 없습니다.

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

## 격리 실제 연결 뒤 운영 적용

1. `supabase/migrations/20261229100000_mcp_oauth.sql`의 단일 DO를 적용합니다. `pg_catalog`와 `information_schema`를 제외한 스키마에서 역할의 예상 밖 권한이 확인되면 객체 이름을 보고 멈춥니다. 기존 역할이나 PUBLIC 권한을 임의로 고치지 않습니다.
2. 관리자만 다음 표에 기존 사용자 UUID 정확히 두 개를 넣습니다. 계정 ID는 서버 환경의 목록과 일치해야 합니다.

   ```sql
   insert into mcp_oauth_private.allowed_users (user_id)
   values ('<first-user-uuid>'), ('<second-user-uuid>');
   ```

3. 승인된 보안 연결에서 대화형 psql의 `\password kimjipsa_mcp_oauth`로 로그인 비밀번호를 설정합니다. 비밀번호를 SQL Editor 문장이나 로그에 넣지 않습니다. Vercel에서 프로젝트가 지원하는 TLS 검증 연결 문자열과 제한된 연결 수를 사용합니다. DB 연결 사용자는 `kimjipsa_mcp_oauth` 전용입니다. Supabase Dashboard → Database Settings → SSL Configuration에서 CA 인증서를 내려받아 PEM 전체를 Vercel의 서버 전용 `MCP_OAUTH_DATABASE_CA`에 넣고 공식 DB 또는 풀러 호스트를 연결 문자열에 지정합니다. [Supabase SSL](https://supabase.com/docs/guides/platform/ssl-enforcement) [PostgreSQL psql](https://www.postgresql.org/docs/current/app-psql.html)

| 서버 환경 변수           | 값의 형식                                                                                                                                                                              |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MCP_OAUTH_ENABLED`      | 처음에는 `false`, 격리 검사 시에만 `true`                                                                                                                                              |
| `MCP_OAUTH_ORIGIN`       | 고정 공개 HTTPS origin. 뒤에 경로 없음                                                                                                                                                 |
| `MCP_OAUTH_USERS`        | 기존 사용자 UUID 두 개, 소문자, 쉼표로 구분                                                                                                                                            |
| `MCP_OAUTH_DATABASE_URL` | 제한된 로그인 TLS 접속 문자열                                                                                                                                                          |
| `MCP_OAUTH_DATABASE_CA`  | Supabase 프로젝트의 DB CA 인증서 원문 PEM 전체                                                                                                                                         |
| `MCP_OAUTH_COOKIE_KEY`   | 길이 43자 이상인 고정 무작위 비밀                                                                                                                                                      |
| `MCP_OAUTH_STORAGE_KEY`  | 고정 32바이트 무작위 키의 base64 표현                                                                                                                                                  |
| `MCP_OAUTH_JWKS`         | 고정 RSA 개인 서명 키가 들어 있는 JWKS JSON                                                                                                                                            |
| `MCP_OAUTH_CLIENTS`      | `claude`, `chatgpt` 각각 `client_id`, `redirect_uri`, 필요 시 `client_secret`과 `client_secret_method`(기본 basic, 필요한 경우 post). 승인된 앱 설정에서 확인한 정확한 redirect를 입력 |

4. 승인된 격리 프로젝트에서 Supabase의 Auth redirect 허용 목록에 기존 콜백과 MCP 복귀용 `/auth/callback?mcp=1`의 정확한 배포 URL이 수락되는지 확인합니다. 사용자 승인으로 **꺼진 채 먼저 배포**합니다. Vercel 환경 변수 변경을 적용하는 새 배포로 격리 환경에서 켠 뒤 보호 리소스와 OAuth 발견 문서, 공개 HTTPS issuer·endpoint, TLS·쿠키·로그 정제, Google·Kakao 콜백, Claude·ChatGPT 고정 등록·토큰 인증 방식, 멤버십·타인의 개인 할 일·페이지 누출, 원자적 교환과 갱신 경쟁·재사용, 갱신 직후 이전 refresh token으로 재시도했을 때 grant가 해제되는지와 재연결, 90일 만료·연결 해제를 확인합니다. 인증 코드·토큰·비밀 값은 로그에서 검사할 때도 운영 값 대신 격리 값만 사용합니다. 독립된 연결로 SQL 접근 권한을 확인하고, **실제 격리 Vercel 함수가 CA·호스트를 검증하여 DB 연결에 성공하는지** 확인합니다. 인증서 오류를 우회하지 않습니다.
5. 운영에서 두 계정이 실제로 조회되기 전에는 기존 비밀 주소를 유지합니다. 기존 키 철회와 anon EXECUTE 회수, 나중의 옛 객체 DROP은 별도 승인된 전환입니다. 이전 기능의 전체 제거 SQL은 공유 조회 역할도 지우므로 혼용하지 않습니다.

## 고정 클라이언트 값 전달

관리자는 Claude와 ChatGPT별로 강한 무작위 client ID를 설정하고, 기밀 클라이언트에는 별도 secret을 발급합니다. 정확한 callback과 인증 방식도 앱별로 기록합니다. 두 사용자에게 각 앱의 client ID와 필요한 경우 secret, 입력할 인증 방식을 제한된 비밀 공유 수단으로 개별 전달합니다. 사용자는 해당 앱의 사용자 지정 MCP OAuth 설정에 관리자에게 받은 값을 입력합니다. 앱 화면, 공용 채팅, 이슈, SQL Editor에 secret을 남기지 않습니다.

## OAuth 되돌리기

OAuth 플래그를 끈 배포를 적용하고 해당 DB 로그인 연결을 종료한 뒤 `supabase/rollback/20261229100000_mcp_oauth.sql`을 실행합니다. OAuth 연결·토큰·설정 데이터가 제거됩니다. 기존 비밀 주소 데이터와 권한, 기존 읽기 함수 역할은 남습니다. OAuth 관련 비밀 설정을 제거하고 기존 앱 배포를 확인합니다. 이미 연결 앱에 전달된 내용은 회수할 수 없습니다.

영속 DB에서 실제 동작 및 SQL Editor 실행은 이번 구현에서 확인하지 않았습니다. 정상 토큰 발급 한도는 고정 client별로 적용하고 실패 요청은 별도 IP 한도에 넣습니다. 승인·동의·Bearer 조회도 IP 한도를 적용합니다. Vercel이 덮어쓴 단일 IP만 사용하며, 제공되지 않거나 잘못된 경우는 별도 공통 버킷을 사용합니다. 실제 배포에서 IP 헤더의 신뢰 조건을 확인합니다. [Vercel 요청 헤더](https://vercel.com/docs/headers/request-headers) OAuth 코드 및 토큰 원문이 Vercel 요청 로그 등에 남지 않는지는 별도의 격리 검증 사항입니다.
