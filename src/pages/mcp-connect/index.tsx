"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { LoginButtons } from "@/features/account";
import { Button, ConfirmDialog, Text } from "@/shared/ui";

import { confirmationStorageKey, McpWriteConfirmation } from "./confirmation";

const api = "/api/mcp-oauth";
type Consent = {
  uid: string;
  client: string;
  loopbackAddress?: string;
  account: string;
  eventAccess: "read" | "write";
  requestedAt: number | null;
  writes?: ("todo" | "shopping")[];
};
type Connection = { id: string; client: string; approvedAt: string };

function formatConnectionTime(value: string | number) {
  return new Date(value).toLocaleString("ko-KR");
}

function subscribeToFragment(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

function currentReference() {
  const target =
    window.location.hash.slice(1) ||
    sessionStorage.getItem(confirmationStorageKey);
  return target && /^[0-9a-f-]{36}$/i.test(target) ? target : null;
}

export function McpConsentPage() {
  const reference = useSyncExternalStore(
    subscribeToFragment,
    currentReference,
    () => undefined,
  );
  useEffect(() => {
    if (reference && !window.location.hash)
      window.history.replaceState(null, "", "#" + reference);
    if (reference !== undefined)
      sessionStorage.removeItem(confirmationStorageKey);
  }, [reference]);
  if (reference === undefined) return null;
  return reference ? (
    <McpWriteConfirmation key={reference} reference={reference} />
  ) : (
    <McpOAuthConsent />
  );
}

function McpOAuthConsent() {
  const [consent, setConsent] = useState<Consent>();
  const [state, setState] = useState("loading");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(api + "/interaction", {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401) return setState("login");
        if (!response.ok) return setState("error");
        const data = await response.json();
        if (data.next) window.location.assign(data.next);
        else setConsent(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("error");
      });
    return () => controller.abort();
  }, []);
  async function decide(approve: boolean) {
    if (!consent || pending) return;
    setPending(true);
    try {
      const response = await fetch(api + "/interaction", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uid: consent.uid,
          approve,
          eventAccess: consent.eventAccess,
          writes: consent.writes ?? [],
        }),
      });
      if (!response.ok) throw new Error();
      window.location.assign((await response.json()).next);
    } catch {
      setConsent(undefined);
      setState("error");
      setPending(false);
    }
  }
  if (state === "login")
    return (
      <main className="p-6">
        <Text as="h1">김집사 연결 로그인</Text>
        <LoginButtons mcpConnect />
      </main>
    );
  if (state === "error")
    return (
      <main className="p-6">
        <Text role="alert">
          연결할 수 없어요. 연결 앱에서 다시 시작해 주세요.
        </Text>
      </main>
    );
  return (
    <main className="p-6">
      {!consent && <Text role="status">연결 요청을 확인하고 있어요.</Text>}
      {consent && (
        <ConfirmDialog
          open
          destructive={false}
          title={
            consent.eventAccess === "write" || consent.writes?.length
              ? "김집사 조회와 변경 요청을 허용할까요?"
              : "김집사 조회를 허용할까요?"
          }
          targetName={consent.client}
          description="우리 가정의 공유 일정과 할 일, 내 개인 일정과 할 일, 미구매 장보기가 연결 앱으로 전송돼요. 연결은 최대 90일 유지돼요. 방금 직접 연결을 시작하지 않았다면 취소하세요."
          confirmLabel={
            consent.eventAccess === "write" || consent.writes?.length
              ? "권한 허용"
              : "조회 허용"
          }
          pending={pending}
          onConfirm={() => void decide(true)}
          onOpenChange={(open) => {
            if (!open) void decide(false);
          }}
        >
          <Text>{consent.account}</Text>
          {consent.loopbackAddress && (
            <Text as="p">돌아갈 주소 {consent.loopbackAddress}</Text>
          )}
          {consent.eventAccess === "write" && (
            <Text>
              일정 등록과 수정을 허용해요. 연결 앱의 MCP 확인창에서 직접
              승인해야 저장돼요.
            </Text>
          )}
          {consent.writes?.map((domain) => (
            <Text key={domain}>
              {domain === "todo" ? "공유 할 일과 내 개인 할 일" : "장보기"} 변경
              요청을 허용해요. 김집사에서 직접 확인해야 실행돼요.
              {domain === "shopping"
                ? " 구매를 확인할 때 재고 반영에 필요한 단위·분류·보관 장소를 연결 앱에서 조회할 수 있어요."
                : ""}
            </Text>
          ))}
          {consent.requestedAt && (
            <Text>요청 시각 {formatConnectionTime(consent.requestedAt)}</Text>
          )}
        </ConfirmDialog>
      )}
    </main>
  );
}

export function McpConnectionsPage({ url }: { url: string }) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [message, setMessage] = useState("");
  const [target, setTarget] = useState<Connection>();
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(api + "/connections", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        setConnections(await response.json());
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setMessage("연결 목록을 불러오지 못했어요.");
      });
    return () => controller.abort();
  }, []);
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage("복사했어요.");
    } catch {
      setMessage("복사하지 못했어요. 화면의 텍스트를 직접 복사해 주세요.");
    }
  }
  async function revoke() {
    if (!target || pending) return;
    setPending(true);
    try {
      const response = await fetch(api + "/connections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grant: target.id }),
      });
      if (!response.ok) throw new Error();
      setConnections((current) =>
        current.filter((grant) => grant.id !== target.id),
      );
      setTarget(undefined);
      setMessage("연결을 해제했어요.");
    } catch {
      setMessage("연결을 해제하지 못했어요.");
    } finally {
      setPending(false);
    }
  }
  const claudeCodeCommand = `claude mcp add --scope user --transport http kimjipsa ${url}`;
  const codexCommand = `codex mcp add kimjipsa --url ${url}`;
  return (
    <main className="mx-auto grid max-w-lg gap-4 p-6">
      <Text as="h1">MCP 연결 방법</Text>
      <Text as="h2">Claude</Text>
      <Text>
        커넥터에서 사용자 지정 원격 커넥터를 추가하고 아래 주소를 붙여넣으세요.
        OAuth에서 자동 등록(DCR)을 선택하고 연결을 누르세요.
      </Text>
      <Text as="h2">ChatGPT</Text>
      <Text>
        ChatGPT 웹의 플러그인에서 사용자 지정 MCP 서버를 추가하고 아래 주소를
        붙여넣으세요. OAuth와 자동 등록(DCR)을 선택하고 Client ID와 Secret은
        비워 두세요.
      </Text>
      <Text>
        일정 등록과 수정은 연결 앱에서 MCP 확인창을 지원할 때만 가능해요.
      </Text>
      <Text>{url}</Text>
      <Button onClick={() => void copy(url)}>주소 복사</Button>
      <Text as="h2">Claude Code CLI</Text>
      <Text>터미널에서 아래 명령을 차례대로 실행하세요.</Text>
      <Text>
        <code>{claudeCodeCommand}</code>
      </Text>
      <Button variant="gray" onClick={() => void copy(claudeCodeCommand)}>
        Claude Code 등록 명령 복사
      </Button>
      <Text>
        <code>claude mcp login kimjipsa</code>
      </Text>
      <Text as="h2">Codex CLI</Text>
      <Text>
        <code>{codexCommand}</code>
      </Text>
      <Button variant="gray" onClick={() => void copy(codexCommand)}>
        Codex 등록 명령 복사
      </Button>
      <Text>등록할 때 로그인 창이 열리지 않으면 아래 명령을 실행하세요.</Text>
      <Text>
        <code>codex mcp login kimjipsa</code>
      </Text>
      <Text>
        브라우저에서 김집사에 로그인하고 조회를 허용하세요. 변경 요청 권한이
        표시되면 함께 허용할 수 있어요.
      </Text>
      <Text>
        CLI 연결은 동의 화면에 ‘로컬 앱 (이름 미확인)’으로 표시돼요. 방금
        터미널에서 시작한 연결인지 확인하세요.
      </Text>
      <Text role="status">{message}</Text>
      {connections.map((connection) => (
        <div
          key={connection.id}
          className="flex items-center justify-between gap-2"
        >
          <div>
            <Text as="p">{connection.client}</Text>
            <Text as="p">
              허용 시각 {formatConnectionTime(connection.approvedAt)}
            </Text>
          </div>
          <Button variant="gray" onClick={() => setTarget(connection)}>
            연결 해제
          </Button>
        </div>
      ))}
      <ConfirmDialog
        open={Boolean(target)}
        onOpenChange={(open) => {
          if (!open && !pending) setTarget(undefined);
        }}
        title="이 연결을 해제할까요?"
        targetName={target?.client}
        description="이 연결로는 앞으로 김집사 항목을 조회할 수 없어요."
        confirmLabel="연결 해제"
        onConfirm={() => void revoke()}
        pending={pending}
      >
        {target && (
          <Text as="p">
            허용 시각 {formatConnectionTime(target.approvedAt)}
          </Text>
        )}
      </ConfirmDialog>
    </main>
  );
}
