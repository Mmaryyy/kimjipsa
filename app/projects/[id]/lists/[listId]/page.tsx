import { redirect } from "next/navigation";
import { legacyChoicePath } from "@/app/project-list-route";
import { ProjectLists } from "@/pages/project";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string; listId: string }>;
}) {
  const { id, listId } = await params;
  const choicePath = await legacyChoicePath(id, listId);
  if (choicePath) redirect(choicePath);
  return <ProjectLists id={id} listId={listId} />;
}
