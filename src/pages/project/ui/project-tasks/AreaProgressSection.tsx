import {
  projectProgress,
  taskStatusLabels,
  type ProjectDetail,
  type ProjectTask,
} from "@/entities/project";
import { SectionHeader } from "@/shared/ui";

const statusColors = {
  done: "bg-success",
  in_progress: "bg-sys-cyan",
  todo: "bg-sys-gray5",
  on_hold: "bg-warning",
};
const cellStyle = "inline-block size-3 rounded-[var(--r-bar)]";

function AreaProgress({
  name,
  tasks,
  odId,
}: {
  name: string;
  tasks: ProjectTask[];
  odId: string;
}) {
  const { done, total } = projectProgress(tasks);
  return (
    <li className="py-2" data-od-id={odId}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 truncate font-semibold">{name}</h3>
        <span className="text-caption text-muted-foreground tabular-nums">
          {done}/{total}
        </span>
      </div>
      {total ? (
        <ul
          className="mt-2 flex flex-wrap gap-[3px]"
          aria-label={`${name} 할 일 상태`}
        >
          {tasks.map((task) => (
            <li
              key={task.id}
              className={`${cellStyle} ${statusColors[task.status]}`}
              title={task.title}
            >
              <span className="sr-only">
                {task.title} · {taskStatusLabels[task.status]}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-caption text-muted-foreground">할 일 없음</p>
      )}
    </li>
  );
}

export default function AreaProgressSection({
  areas,
  tasks,
}: Pick<ProjectDetail, "areas" | "tasks">) {
  const grouped = Map.groupBy(tasks, (task) => task.area_id);
  const ungrouped = grouped.get(null);
  return (
    <section
      aria-labelledby="prj-area-progress-title"
      data-od-id="prj-area-cells"
    >
      <SectionHeader title="영역별 할 일" id="prj-area-progress-title" />
      {areas.length || ungrouped ? (
        <>
          <ul className="space-y-2" data-od-id="prj-area-progress">
            {areas.map((area) => (
              <AreaProgress
                key={area.id}
                name={area.name}
                tasks={grouped.get(area.id) ?? []}
                odId={`prj-area-${area.id}`}
              />
            ))}
            {ungrouped && (
              <AreaProgress
                name="영역 없음"
                tasks={ungrouped}
                odId="prj-area-none"
              />
            )}
          </ul>
          <ul
            className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-caption-sm text-muted-foreground"
            aria-label="범례"
          >
            {Object.entries(statusColors).map(([status, color]) => (
              <li className="flex items-center gap-1.5" key={status}>
                <span aria-hidden className={`${cellStyle} ${color}`} />
                {taskStatusLabels[status as ProjectTask["status"]]}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-caption text-muted-foreground">
          영역을 나누면 진행을 묶어 볼 수 있어요.
        </p>
      )}
    </section>
  );
}
