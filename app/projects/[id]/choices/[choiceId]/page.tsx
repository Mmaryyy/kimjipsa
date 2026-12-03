import { ProjectChoiceDetail } from "@/pages/project";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; choiceId: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const [{ id, choiceId }, { from }] = await Promise.all([
    params,
    searchParams,
  ]);
  return (
    <ProjectChoiceDetail
      id={id}
      choiceId={choiceId}
      backHref={
        from === "overview"
          ? `/projects/${id}`
          : from === "tasks"
            ? `/projects/${id}/tasks`
            : `/projects/${id}/choices`
      }
    />
  );
}
