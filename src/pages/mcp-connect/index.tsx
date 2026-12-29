"use client";
import { useEffect, useState } from "react";
import { LoginButtons } from "@/features/account";
import { Button, ConfirmDialog, Text } from "@/shared/ui";

const api = "/api/mcp-oauth";
type Consent = {
  uid: string;
  client: string;
  account: string;
  requestedAt: number | null;
};
type Connection = { id: string; client: string; approvedAt: string };

export function McpConsentPage() {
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
        body: JSON.stringify({ uid: consent.uid, approve }),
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
          title="김집사 조회를 허용할까요?"
          targetName={consent.client}
          description="우리 가정의 공유 할 일, 내 개인 할 일과 미구매 장보기가 연결 앱으로 전송돼요. 연결은 최대 90일 유지돼요. 방금 직접 연결을 시작하지 않았다면 취소하세요."
          confirmLabel="조회 허용"
          pending={pending}
          onConfirm={() => void decide(true)}
          onOpenChange={(open) => {
            if (!open) void decide(false);
          }}
        >
          <Text>{consent.account}</Text>
          {consent.requestedAt && (
            <Text>
              요청 시각 {new Date(consent.requestedAt).toLocaleString("ko-KR")}
            </Text>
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
  const command = `claude mcp add --transport http kimjipsa ${url}`;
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
  return (
    <main className="mx-auto grid max-w-lg gap-4 p-6">
      <Text as="h1">MCP 연결 방법</Text>
      <Text as="h2">Claude</Text>
      <Text>
        커넥터에서 사용자 지정 원격 커넥터를 추가하고 OAuth에서 직접 등록한
        클라이언트를 선택한 뒤 관리자에게 받은 값을 입력하세요.
      </Text>
      <Text as="h2">ChatGPT</Text>
      <Text>
        플러그인에서 사용자 지정 MCP 서버를 추가하고 OAuth에 관리자에게 받은
        클라이언트 정보를 입력하세요.
      </Text>
      <Text>{url}</Text>
      <Button onClick={() => void copy(url)}>주소 복사</Button>
      <Text as="h2">Claude Code</Text>
      <Text>{command}</Text>
      <Button onClick={() => void copy(command)}>명령 복사</Button>
      <Text role="status">{message}</Text>
      {connections.map((connection) => (
        <div
          key={connection.id}
          className="flex items-center justify-between gap-2"
        >
          <Text>{connection.client}</Text>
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
      />
    </main>
  );
}
