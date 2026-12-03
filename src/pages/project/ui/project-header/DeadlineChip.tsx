import { projectDeadlineDays } from "@/entities/project";
import { cn } from "@/shared/lib";

export default function DeadlineChip({
  date,
  today,
}: {
  date: string;
  today: string;
}) {
  const days = projectDeadlineDays(date, today);
  let label = `D-${days}`;
  if (days < 0) label = `${-days}일 지남`;
  if (days === 0) label = "오늘";
  return (
    <time
      dateTime={date}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-control bg-sys-gray5 px-2 py-0.5 text-caption font-semibold tabular-nums",
        days === 0 && "bg-[var(--accent-soft)] text-[var(--accent-text)]",
        days > 0 && days <= 7 && "text-[var(--accent-text)]",
      )}
    >
      {days < 0 && (
        <span aria-hidden className="size-1.5 rounded-full bg-warning" />
      )}
      {label}
    </time>
  );
}
