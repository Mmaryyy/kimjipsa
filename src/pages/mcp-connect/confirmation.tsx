"use client";

import { useEffect, useState } from "react";
import { LoginButtons } from "@/features/account";
import { Button, ConfirmDialog, Text, Toast } from "@/shared/ui";

export const confirmationStorageKey = "mcp-confirmation-login";
const path = "/api/mcp/confirmation";

const actions = {
  todo: {
    add: "할 일 추가",
    save: "할 일 수정",
    set_done: "할 일 완료 상태 변경",
    delete: "할 일 삭제",
    undo: "할 일 복원",
  },
  shopping: {
    add: "장보기 추가",
    save: "장보기 수정",
    check: "장보기 체크 상태 변경",
    delete: "장보기 삭제",
    "clear-checked": "체크된 장보기 삭제",
    "delete-selected": "선택한 장보기 삭제",
    checkout: "구매 완료",
    "undo-restock": "구매 및 재고 반영 되돌리기",
  },
};

const labels: Record<string, string> = {
  executed: "변경을 완료했어요.",
  cancelled: "변경 요청을 취소했어요. 연결 앱에서 새 요청을 만들 수 있어요.",
  stale: "대상이나 값이 바뀌었어요. 연결 앱에서 다시 요청해 주세요.",
  expired: "확인 시간이 지났어요. 연결 앱에서 다시 요청해 주세요.",
  unavailable:
    "이 변경 요청을 확인할 수 없어요. 연결 앱에서 다시 요청해 주세요.",
  error: "처리 상태를 확인하지 못했어요. 이 페이지를 새로고침해 주세요.",
};

type Values = Record<string, string | number | boolean | null>;
type Preview = {
  status: string;
  client?: string;
  account?: string;
  domain?: keyof typeof actions;
  action?: string;
  before?: Values | Values[] | null;
  after?: Values | Values[] | null;
  undoAvailable?: boolean;
};

function PreviewValues({
  title,
  values,
}: {
  title: string;
  values?: Values | Values[] | null;
}) {
  const rows = Array.isArray(values) ? values : values ? [values] : [];
  if (!rows.length) return null;
  return (
    <section>
      <Text as="h2">{title}</Text>
      {rows.map((row, index) => (
        <dl key={index}>
          {Object.entries(row).map(([label, value]) => (
            <div key={label}>
              <dt>
                <Text>{label}</Text>
              </dt>
              <dd>
                <Text>
                  {typeof value === "boolean"
                    ? value
                      ? "예"
                      : "아니요"
                    : value || value === 0
                      ? value
                      : "없음"}
                </Text>
              </dd>
            </div>
          ))}
        </dl>
      ))}
    </section>
  );
}

export function McpWriteConfirmation({ reference }: { reference: string }) {
  const [result, setResult] = useState<Preview>({ status: "loading" });
  const [pending, setPending] = useState(false);
  const [undoNotice, setUndoNotice] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(path, {
      headers: { "x-mcp-reference": reference },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401) {
          sessionStorage.setItem(confirmationStorageKey, reference);
          setResult({ status: "login" });
        } else if (response.ok) {
          setResult(await response.json());
        } else {
          setResult({
            status: response.status === 404 ? "unavailable" : "error",
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ status: "error" });
      });
    return () => controller.abort();
  }, [reference]);

  async function decide(decision: "approve" | "cancel") {
    if (pending) return;
    setPending(true);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: {
          "x-mcp-reference": reference,
          "x-mcp-decision": decision,
        },
      });
      const updated: Preview = response.ok
        ? await response.json()
        : { status: "error" };
      setResult(updated);
      setUndoNotice(updated.undoAvailable === true);
    } catch {
      setResult({ status: "error" });
    } finally {
      setPending(false);
    }
  }

  const domainActions: Record<string, string> | undefined = result.domain
    ? actions[result.domain]
    : undefined;
  const title = domainActions?.[result.action ?? ""];
  const isDelete = ["delete", "delete-selected", "clear-checked"].includes(
    result.action ?? "",
  );
  return (
    <main className="p-6">
      <Text as="h1">김집사 변경 확인</Text>
      {result.status === "login" ? <LoginButtons mcpConnect /> : null}
      {result.status === "loading" ? (
        <Text role="status">변경 요청을 확인하고 있어요.</Text>
      ) : null}
      {labels[result.status] ? (
        <Text role="status">{labels[result.status]}</Text>
      ) : null}
      <Toast
        open={undoNotice}
        onOpenChange={setUndoNotice}
        duration={30_000}
        message="되돌리려면 실행 시점부터 30초 안에 연결 앱에서 취소 요청을 만들고 김집사에서 확인까지 끝내야 해요."
      />
      {result.status === "error" ? (
        <Button onClick={() => window.location.reload()}>다시 확인</Button>
      ) : null}
      {result.status === "pending" && title ? (
        <ConfirmDialog
          open
          title={title}
          confirmLabel="실행하기"
          description={`${result.client} · ${result.account}`}
          destructive={isDelete}
          pending={pending}
          onConfirm={() => void decide("approve")}
          onOpenChange={(open) => {
            if (!open) void decide("cancel");
          }}
        >
          <div className="max-h-[50dvh] overflow-y-auto">
            <PreviewValues title="변경 전" values={result.before} />
            <PreviewValues title="변경 후" values={result.after} />
            {isDelete ? (
              <Text>
                {result.domain === "todo"
                  ? "삭제 후 30초 안에 연결 앱에서 복원 요청을 만들고 김집사에서 확인까지 끝내야 해요."
                  : "삭제하면 되돌릴 수 없어요."}
              </Text>
            ) : null}
          </div>
        </ConfirmDialog>
      ) : null}
    </main>
  );
}
