import { ProjectTasks } from "@/pages/project";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    task?: string | string[];
    attach?: string | string[];
    edit?: string | string[];
  }>;
}) {
  const [{ id }, { task, attach, edit }] = await Promise.all([
    params,
    searchParams,
  ]);
  return (
    <ProjectTasks
      id={id}
      editTaskId={typeof edit === "string" ? edit : undefined}
      attachTaskId={typeof attach === "string" ? attach : undefined}
      focusedTaskId={typeof task === "string" ? task : undefined}
    />
  );
}
