const linkOrPrivate =
  /(?:[a-z][a-z\d+.-]*:\/\/|www\.|[a-z0-9-]+\.(?:com|net|org|kr|io)\b|\]\(|(?:mailto|tel|data|javascript):|[\p{Cc}<>]|(?:개인|비공개)\s*(?:일정|할\s*일))/iu;

type Fact = {
  area: string;
  title: string;
  start?: number | null;
  end?: number | null;
};
export type BriefingModel = {
  limit: number;
  sample: { count: number; items: Fact[] }[];
  required: Record<"push" | "opening", number[]>;
};
type Draft = {
  push: string;
  opening: string;
  pushFacts: number[];
  openingFacts: number[];
};

const digits = (text: string) =>
  Array.from(text.normalize("NFKC").matchAll(/\d+/g), ([value]) =>
    value.replace(/^0+(?=\d)/, ""),
  );
const comparable = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

export function validateBriefingDraft(model: BriefingModel, draft: Draft) {
  const facts = model.sample.flatMap(({ items }) => items);
  const count = model.sample.reduce((sum, area) => sum + area.count, 0);
  const times = facts
    .flatMap(({ start, end }) => [start, end])
    .filter((time) => time != null);
  const numbers = new Set([
    ...facts.flatMap(({ title }) => digits(title)),
    count.toString(),
    ...model.sample.map(({ count }) => String(count)),
    ...times.flatMap((time) =>
      [Math.floor(time / 60), Math.floor(time / 60) % 12 || 12, time % 60].map(
        String,
      ),
    ),
  ]);
  let uncertainTitle = false;
  for (const name of ["push", "opening"] as const) {
    const text = draft[name].normalize("NFKC");
    const used = draft[`${name}Facts`];
    if (
      !text.trim() ||
      Array.from(text).length > (name === "push" ? model.limit : 600)
    )
      return "length";
    if (linkOrPrivate.test(text)) return "unsafe_text";
    if (
      used.some((id) => !facts[id - 1]) ||
      model.required[name].some((id) => !used.includes(id))
    )
      return "missing_or_unknown_fact";
    const mentioned = comparable(text);
    const categories: Record<string, RegExp> = {
      event: /일정|약속|겹|방문/,
      todo: /할일|준비|챙|처리/,
      due: /마감|기한/,
      cart: /장보|구매|사두/,
      stock: /재고|부족|채워|떨어/,
    };
    const normalizedTitles = model.required[name]
      .map((id) => facts[id - 1])
      .filter(Boolean);
    if (
      normalizedTitles.length &&
      normalizedTitles.every((fact) => {
        const tokens = fact.title
          .normalize("NFKC")
          .split(/[^\p{L}\p{N}]+/u)
          .map(comparable);
        return (
          !categories[fact.area]?.test(mentioned) &&
          !tokens.some(
            (token) => token.length >= 2 && mentioned.includes(token),
          )
        );
      })
    )
      return "missing_fact_context";
    if (digits(text).some((number) => !numbers.has(number)))
      return "unknown_number";
    for (const [
      ,
      meridiem,
      hourText,
      clockMinutes,
      koreanMinutes,
    ] of text.matchAll(
      /(오전|오후)?\s*(\d{1,2})(?::(\d{2})|\s*시(?!간|작)(?:\s*(\d{1,2})\s*분)?)/g,
    )) {
      const hour = Number(hourText);
      const minute = Number(clockMinutes ?? koreanMinutes ?? 0);
      if (
        meridiem
          ? !times.includes(
              ((hour % 12) + (meridiem === "오후" ? 12 : 0)) * 60 + minute,
            )
          : !times.some(
              (time) =>
                time % 60 === minute &&
                [
                  Math.floor(time / 60),
                  Math.floor(time / 60) % 12 || 12,
                ].includes(hour),
            )
      )
        return "unknown_time";
    }
    for (const [, quoted] of text.matchAll(/[‘“"「]([^’”"」]+)[’”"」]/gu)) {
      const name = comparable(quoted);
      if (
        name &&
        !facts.some(({ title }) => {
          const known = comparable(title);
          return known && (name.includes(known) || known.includes(name));
        })
      )
        uncertainTitle = true;
    }
  }
  return uncertainTitle ? "unverified_title" : null;
}
