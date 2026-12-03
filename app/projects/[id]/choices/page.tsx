import { ProjectChoices } from "@/pages/project";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ task?: string | string[] }>;
}) {
  const [{ id }, { task }] = await Promise.all([params, searchParams]);
  return (
    <ProjectChoices
      id={id}
      initialTaskId={typeof task === "string" ? task : undefined}
    />
  );
}
