import { expect, it } from "vitest";
import { validateBriefingDraft } from "./briefing-validation.mts";

const model = {
  limit: 54,
  sample: [
    {
      count: 1,
      items: [{ area: "event", title: "회의@강남 v2.ko", start: 930 }],
    },
  ],
  required: { push: [1], opening: [1] },
};
const draft = {
  push: "오후 3시 30분에 강남 약속이 있어요.",
  opening: "회의@강남 v2.ko 일정을 챙겨 주세요.",
  pushFacts: [1],
  openingFacts: [1],
};
it("자연스러운 바꿔 쓰기와 제목 속 점·골뱅이를 허용한다", () => {
  expect(validateBriefingDraft(model, draft)).toBeNull();
  expect(
    validateBriefingDraft(model, {
      ...draft,
      opening: "‘강남 미팅’ 일정이 있어요.",
    }),
  ).toBe("unverified_title");
});

it.each([
  [{ pushFacts: [] }, "missing_or_unknown_fact"],
  [{ push: "아침부터 산책 어떠세요?" }, "missing_fact_context"],
  [{ push: "오전 3시 30분에 강남 약속이 있어요." }, "unknown_time"],
  [{ push: "강남 약속이 42건 있어요." }, "unknown_number"],
  [{ push: "강남 약속 https://example.test" }, "unsafe_text"],
  [{ push: "강남 약속 example.com" }, "unsafe_text"],
  [{ opening: "개인 일정도 챙겨 주세요." }, "unsafe_text"],
  [{ push: "가".repeat(55) }, "length"],
])("확인할 수 없는 문장을 사유로 분류한다", (patch, reason) => {
  expect(validateBriefingDraft(model, { ...draft, ...patch })).toBe(reason);
});
