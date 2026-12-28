import Link from "next/link";
import { ChevronRight } from "lucide-react";
import {
  projectBudget,
  projectModuleLabels,
  projectShortPeriod,
  type ProjectDetail,
} from "@/entities/project";
import { formatAmount, type AmountFormat } from "@/shared/lib";
import { List, SectionHeader } from "@/shared/ui";

function OverviewModules({
  data,
  amountFormat,
}: {
  data: ProjectDetail;
  amountFormat: AmountFormat;
}) {
  const { project, lists, listItems, reservations, itinerary, expenses } = data;
  const money = (value: number | bigint) => formatAmount(value, amountFormat);
  const base = `/projects/${project.id}`;
  const byList = Map.groupBy(listItems, (item) => item.list_id);
  const people = lists.filter((list) => list.kind === "people");

  const rosterCount = people.reduce(
    (sum, list) => sum + (byList.get(list.id)?.length ?? 0),
    0,
  );
  const unpaid = reservations
    .filter(
      (item) =>
        item.status !== "cancelled" &&
        item.status !== "reviewing" &&
        Number.isInteger(item.total_amount ?? 0) &&
        Number.isInteger(item.paid_amount ?? 0),
    )
    .reduce(
      (sum, item) =>
        sum + BigInt(item.total_amount ?? 0) - BigInt(item.paid_amount ?? 0),
      BigInt(0),
    );
  const dates = itinerary
    .flatMap((item) => [item.starts_on, item.ends_on ?? item.starts_on])
    .sort();
  const budget = projectBudget(
    expenses,
    project.budget_limit,
    data.budgetReservations ?? reservations,
  );
  const cap =
    project.budget_limit === null
      ? "상한 미정"
      : `상한 ${money(project.budget_limit)}`;

  const rows: { path: string; label: string; detail: string }[] = [];
  const detail = {
    reservations: `결제 남음 ${money(unpaid)}`,
    itinerary: dates.length
      ? `${projectShortPeriod(dates[0], dates.at(-1) ?? null, "")} · ${itinerary.length}개`
      : "비어 있어요",
    budget: `${money(budget.actual)} 지출 · ${cap}`,
  };
  for (const projectModule of [
    "reservations",
    "itinerary",
    "budget",
    "lists",
  ] as const) {
    if (!project.modules.includes(projectModule)) continue;
    if (projectModule === "lists") {
      rows.push({
        path: "lists",
        label: "목록",
        detail: `${lists.filter((list) => list.kind === "candidates" && !list.choice_id).length}개`,
      });
      rows.push({
        path: "lists?kind=people",
        label: "명단",
        detail: people.length
          ? `${people.length === 1 ? people[0].name : `명단 ${people.length}개`} · ${rosterCount}명`
          : "아직 명단이 없어요",
      });
    } else {
      rows.push({
        path: projectModule,
        label: projectModuleLabels[projectModule],
        detail: detail[projectModule],
      });
    }
  }

  if (rows.length === 0) return null;

  return (
    <section aria-labelledby="prj-modules-title" data-od-id="prj-modules">
      <SectionHeader title="구성 요소" id="prj-modules-title" />
      <List variant="divided">
        {rows.map(({ path, label, detail }, index) => (
          <li key={path}>
            <Link
              href={`${base}/${path}`}
              data-od-id={`prj-module-${index}`}
              className="flex min-h-11 items-center justify-between gap-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="font-semibold">{label}</p>
                <p className="truncate text-caption text-muted-foreground tabular-nums">
                  {detail}
                </p>
              </div>
              <ChevronRight
                aria-hidden
                size={16}
                className="shrink-0 text-muted-foreground"
              />
            </Link>
          </li>
        ))}
      </List>
    </section>
  );
}

export default OverviewModules;
