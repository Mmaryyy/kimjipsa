import { ProjectModules } from "@/pages/project";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string | string[] }>;
}) {
  const [{ id }, { edit }] = await Promise.all([params, searchParams]);
  return (
    <ProjectModules
      id={id}
      module="reservations"
      initialEditor={typeof edit === "string" && edit ? edit : undefined}
    />
  );
}
