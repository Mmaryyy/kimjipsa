import { ProjectTasks } from "@/pages/project";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ task?: string | string[] }>;
}) {
  const [{ id }, { task }] = await Promise.all([params, searchParams]);
  return (
    <ProjectTasks
      id={id}
      focusedTaskId={typeof task === "string" ? task : undefined}
    />
  );
}
