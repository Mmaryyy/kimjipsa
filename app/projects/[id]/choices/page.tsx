import { redirect } from "next/navigation";
import { ProjectChoices } from "@/pages/project";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ task?: string | string[] }>;
}) {
  const [{ id }, { task }] = await Promise.all([params, searchParams]);
  if (typeof task === "string")
    redirect(`/projects/${id}/tasks?attach=${encodeURIComponent(task)}`);
  return <ProjectChoices id={id} />;
}
