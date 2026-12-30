import { requireScopes, type McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { todoFields } from "@/entities/todo/index.server";
import {
  cartDuplicateSchema,
  cartInputSchema,
  checkoutEntrySchema,
} from "@/entities/cart-item/index.server";
import { readOnlyAnnotations } from "../mcp-read";
import { database, oauthOrigin, readScope } from "./store";
import { type WriteDomain, writeScope } from "./write-domains";

const ref = z.string().regex(/^[0-9a-f]{64}$/);
const requestId = z.uuid().transform((value) => value.toLowerCase());
const todoItem = todoFields.extend({
  due_on: z.iso
    .date()
    .refine((date) => !date.startsWith("0000"))
    .nullable(),
});
const before = z.strictObject({ ref });
const previous = z.strictObject({ previous: requestId });
const none = z.strictObject({});
const refs = z.array(before).min(1).max(20);
const shoppingItem = cartInputSchema.omit({ inventory_item_id: true });
const checkoutInput = z.union([
  checkoutEntrySchema.options[0].omit({ id: true }).extend({ ref }),
  checkoutEntrySchema.options[1].omit({ id: true }).extend({ ref }),
]);
const actions = [
  {
    name: "add_todo",
    domain: "todo",
    operation: "add",
    label: "할 일 추가",
    input: z.strictObject({ item: todoItem }),
  },
  {
    name: "update_todo",
    domain: "todo",
    operation: "save",
    label: "할 일 수정",
    input: before.extend({ item: todoItem }),
    destructive: true,
  },
  {
    name: "set_todo_done",
    domain: "todo",
    operation: "set_done",
    label: "할 일 완료 또는 재개",
    input: before.extend({ done: z.boolean() }),
  },
  {
    name: "delete_todo",
    domain: "todo",
    operation: "delete",
    label: "할 일 삭제",
    input: before,
    destructive: true,
  },
  {
    name: "undo_todo_delete",
    domain: "todo",
    operation: "undo",
    label: "방금 삭제한 할 일 복원 (30초 이내)",
    input: previous,
  },
  {
    name: "add_shopping_item",
    domain: "shopping",
    operation: "add",
    label: "장보기 추가. 같은 품목은 합산 또는 별도 추가를 명시합니다.",
    input: z.strictObject({
      item: shoppingItem,
      duplicate: cartDuplicateSchema,
    }),
  },
  {
    name: "update_shopping_item",
    domain: "shopping",
    operation: "save",
    label: "장보기 수정",
    input: before.extend({ item: shoppingItem }),
    destructive: true,
  },
  {
    name: "set_shopping_checked",
    domain: "shopping",
    operation: "check",
    label: "장보기 체크 또는 체크 해제",
    input: before.extend({ checked: z.boolean() }),
  },
  {
    name: "delete_shopping_item",
    domain: "shopping",
    operation: "delete",
    label: "장보기 품목 삭제",
    input: before,
    destructive: true,
  },
  {
    name: "delete_selected_shopping_items",
    domain: "shopping",
    operation: "delete-selected",
    label: "지정한 장보기 품목 일괄 삭제",
    input: z.strictObject({ entries: refs }),
    destructive: true,
  },
  {
    name: "clear_checked_shopping_items",
    domain: "shopping",
    operation: "clear-checked",
    label: "지정한 체크 상태의 장보기 품목 일괄 삭제",
    input: z.strictObject({ entries: refs }),
    destructive: true,
  },
  {
    name: "checkout_shopping",
    domain: "shopping",
    operation: "checkout",
    label:
      "체크한 품목의 구매 완료. 품목마다 구매 완료만 또는 재고 반영을 지정합니다.",
    input: z.strictObject({ entries: z.array(checkoutInput).min(1).max(20) }),
    destructive: true,
  },
  {
    name: "undo_cart_restock",
    domain: "shopping",
    operation: "undo-restock",
    label: "직전 구매 및 재고 반영 되돌리기 (30초 이내)",
    input: previous,
    destructive: true,
  },
] as const;

const statusOutput = z.object({
  id: z.uuid(),
  status: z.enum(["pending", "executed", "cancelled", "stale", "expired"]),
  undoAvailable: z.boolean(),
});
const todoTarget = todoFields.extend({ ref, completed: z.boolean() });
const shoppingTarget = shoppingItem
  .pick({ name: true, quantity: true, memo: true, link_url: true })
  .extend({
    ref,
    checked: z.boolean(),
    unit: z.string().nullable(),
    category: z.string().nullable(),
  });
const option = z.object({ id: z.uuid(), name: z.string() });
const shoppingOptions = z.object({
  units: z.array(option),
  categories: z.array(option),
  locations: z.array(option),
});

function toolResult(result: Record<string, unknown>) {
  return {
    structuredContent: result,
    content: [{ type: "text" as const, text: JSON.stringify(result) }],
  };
}

function toolError(
  message = "변경 요청을 처리할 수 없어요. 대상을 다시 조회하고 입력 값을 확인해 주세요.",
) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

export function registerWriteTools(
  server: McpServer,
  domains: WriteDomain[],
  scopes: Set<string>,
  identity: { accountId: string; grantId: string; clientId: string },
) {
  const { accountId, grantId, clientId } = identity;
  function authorized(domain: WriteDomain) {
    return scopes.has(writeScope(domain));
  }
  function reconsent(domain: WriteDomain) {
    return toolError(
      `연결 앱에서 ${writeScope(domain)} 권한을 추가로 요청하고 김집사에서 동의해 주세요. 권한 추가가 지원되지 않으면 새 연결을 등록한 뒤 도구를 새로고침하세요.`,
    );
  }
  async function request(
    domain: WriteDomain,
    action: string,
    id: string,
    input: object,
  ) {
    if (!authorized(domain)) return reconsent(domain);
    try {
      const [row] = await database()`select mcp_oauth_private.request_write(
        ${grantId}, ${accountId}, ${clientId}, ${domain}, ${action}, ${id},
        ${JSON.stringify(input)}::text::jsonb) as result`;
      if (row?.result?.status === "duplicate")
        return toolError(
          "같은 이름의 미구매 품목이 있어요. 같은 단위라면 수량 합산(merge), 다른 항목으로 담으려면 별도 추가(separate)를 선택해 주세요.",
        );
      if (row?.result?.status === "limited")
        return toolError(
          "이 연결의 요청 한도에 도달했어요. 다음 분에 다시 시도해 주세요.",
        );
      if (row?.result?.status === "conflict")
        return toolError("이 요청 키에 이미 다른 변경이 등록돼 있어요.");
      const result = statusOutput.parse(row?.result);
      return toolResult(
        result.status === "pending"
          ? {
              ...result,
              confirmationUrl: oauthOrigin() + "/mcp-connect#" + result.id,
              message: "김집사에서 본인이 내용을 확인해야 실행돼요.",
            }
          : result,
      );
    } catch {
      return toolError();
    }
  }

  for (const action of actions) {
    if (!domains.includes(action.domain)) continue;
    server.registerTool(
      action.name,
      {
        description:
          action.label + " 요청을 만들고 김집사 확인 링크를 반환합니다.",
        inputSchema: action.input.extend({ requestKey: requestId }),
        scopeChallenge: requireScopes(readScope, writeScope(action.domain)),
        annotations: {
          readOnlyHint: false,
          destructiveHint: "destructive" in action,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      async (args: unknown) => {
        const { requestKey, ...input } = action.input
          .extend({ requestKey: requestId })
          .parse(args);
        return request(action.domain, action.operation, requestKey, input);
      },
    );
  }

  for (const domain of domains) {
    const output = z.object({
      items: z.array(domain === "todo" ? todoTarget : shoppingTarget).max(20),
      nextCursor: ref.nullable(),
      options: shoppingOptions.optional(),
    });
    server.registerTool(
      domain === "todo" ? "find_todo" : "find_shopping_item",
      {
        description: "변경 요청에 쓸 수 있는 대상과 참조를 조회합니다.",
        inputSchema: z.strictObject({
          query: z.string().trim().max(100).default(""),
          cursor: ref.optional(),
        }),
        annotations: readOnlyAnnotations,
        scopeChallenge: requireScopes(readScope, writeScope(domain)),
      },
      async ({ query, cursor }) => {
        if (!authorized(domain)) return reconsent(domain);
        try {
          const [row] =
            await database()`select mcp_oauth_private.find_write_targets(
          ${grantId}, ${accountId}, ${clientId}, ${domain}, ${query}, ${cursor ?? null}) as result`;
          if (row?.result?.status === "limited")
            return toolError(
              "이 연결의 요청 한도에 도달했어요. 다음 분에 다시 시도해 주세요.",
            );
          return toolResult(output.parse(row?.result));
        } catch {
          return toolError();
        }
      },
    );

    server.registerTool(
      `get_${domain}_write_status`,
      {
        description: "이 연결에서 요청한 변경 상태를 조회합니다.",
        inputSchema: none.extend({ id: requestId }),
        annotations: readOnlyAnnotations,
        scopeChallenge: requireScopes(readScope, writeScope(domain)),
      },
      async ({ id }) => request(domain, "status", id, {}),
    );
  }
}
