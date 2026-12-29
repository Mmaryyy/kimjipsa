import { expect, it } from "vitest";
import { morningBriefings } from "./morning-briefing.utils";
import {
  scheduledNotifications,
  type ScheduleSnapshot,
} from "./schedule.utils";

const familyId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const partner = "33333333-3333-4333-8333-333333333333";
const date = "2026-12-29";
const snapshot: ScheduleSnapshot = {
  now: "2026-12-29T01:00:00Z",
  users: [{ id: userId, familyId, morningTime: "10:00:00" }],
  events: [],
  briefingData: [],
};

it("빈 날에도 설정 시각에 규칙 브리핑을 발행하고, KST 자정 전 준비할 수 있어요", () => {
  const { publish, prepare } = morningBriefings(snapshot);
  expect(prepare).toEqual([]);
  expect(publish[0]?.briefing.push).toBe("오늘은 조금 여유 있는 하루예요.");
  expect(Array.from(publish[0]!.briefing.push)).toHaveLength(18);
  const midnight = morningBriefings({
    ...snapshot,
    now: "2026-12-28T14:58:00Z",
    users: [{ id: userId, familyId, morningTime: "00:00:00" }],
  });
  expect(midnight.publish).toEqual([]);
  expect(midnight.prepare[0]?.date).toBe(date);
});

it("개인 일정과 할 일은 본인 상세에만 나타나고 공유 단계와 모델 입력에는 포함되지 않아요", () => {
  const { publish } = morningBriefings({
    ...snapshot,
    events: [userId, partner].map((ownerId) => ({
      id: ownerId,
      familyId,
      ownerId,
      visibility: "private",
      kind: "event",
      title: `${ownerId}개인일정`,
      startDate: date,
      endDate: date,
      startTime: "10:30",
      isAllDay: false,
      remindBefore: null,
    })),
    briefingData: [userId, partner].map((ownerId) => ({
      id: ownerId,
      familyId,
      ownerId,
      area: "todo",
      title: `${ownerId}개인할일`,
    })),
  });
  const [result] = publish;
  expect(result!.briefing.count).toBe(0);
  expect(JSON.stringify(result!.model)).not.toMatch(/개인|22222222|33333333/);
  expect(JSON.stringify(result!.briefing)).not.toMatch(/개인/);
  expect(result!.personal).toHaveLength(2);
  expect(JSON.stringify(result)).not.toContain(partner);
});

it.each([1, 5, 6, 12])(
  "공유 %s건에서 다섯 영역과 글자 예산을 적용해요",
  (count) => {
    const areas = ["event", "todo", "due", "cart", "stock"] as const;
    const { publish } = morningBriefings({
      ...snapshot,
      briefingData: Array.from({ length: count }, (_, index) => ({
        id: userId,
        familyId,
        area: areas[index % areas.length]!,
        title: `${index}-${"🛍️아주 긴 제목".repeat(15)}`,
      })),
    });
    const [entry] = publish;
    expect(entry!.briefing.count).toBe(count);
    expect(entry!.model.sample.map(({ area }) => area)).toEqual(areas);
    for (const { items } of entry!.model.sample)
      expect(items.length).toBeLessThanOrEqual(3);
    expect(Array.from(entry!.briefing.push).length).toBeLessThanOrEqual(
      count <= 5 ? 54 : 48,
    );
  },
);

it("기존 DB에서는 기존 요약을 유지하고 새 DB에서는 같은 날짜의 요약을 대체해요", () => {
  const event = {
    id: userId,
    familyId,
    ownerId: userId,
    visibility: "shared",
    kind: "event",
    title: "저녁 일정",
    startDate: date,
    endDate: date,
    startTime: "18:00",
    isAllDay: false,
    remindBefore: null,
  } as const;
  const current = { ...snapshot, events: [event] };
  expect(scheduledNotifications(current)).toEqual([]);
  expect(
    scheduledNotifications({ ...current, briefingData: undefined })[0]?.key,
  ).toBe(`morning:${userId}:${date}`);
});

it("부족한 재고와 소진된 재고를 서로 다른 사실로 표시해요", () => {
  const { publish } = morningBriefings({
    ...snapshot,
    briefingData: [
      { id: userId, familyId, area: "stock", title: "세제", lowStock: true },
      { id: partner, familyId, area: "stock", title: "두부" },
    ],
  });
  expect(publish[0]?.briefing.paragraphs[0]).toBe(
    "두부 재고는 떨어졌어요. 세제 재고가 얼마 남지 않았어요.",
  );
});

it("수신자 몫의 프로젝트 마감만 단계와 AI 입력에 넣어요", () => {
  const { publish } = morningBriefings({
    ...snapshot,
    briefingData: [
      {
        id: userId,
        familyId,
        area: "due",
        title: "내 마감",
        recipientId: userId,
      },
      {
        id: partner,
        familyId,
        area: "due",
        title: "상대 마감",
        recipientId: partner,
      },
    ],
  });
  expect(publish[0]?.briefing.count).toBe(1);
  expect(publish[0]?.briefing.push).toContain("내 마감");
  expect(JSON.stringify(publish)).not.toContain("상대 마감");
});
