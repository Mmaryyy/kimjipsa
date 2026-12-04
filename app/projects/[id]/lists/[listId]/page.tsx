import { redirect } from "next/navigation";
import { readProject } from "@/entities/project/index.server";
import { ProjectLists } from "@/pages/project";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string; listId: string }>;
}) {
  const { id, listId } = await params;
  const data = await readProject(id);
  const choice = data.decisions.find((row) => row.candidate_list_id === listId);
  if (choice) redirect(`/projects/${id}/choices/${choice.id}`);
  return <ProjectLists id={id} listId={listId} />;
}
