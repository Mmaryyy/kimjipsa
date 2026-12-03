import { SegmentedNavigation } from "@/shared/ui";

export default function ProjectTabs({
  id,
  section,
}: {
  id: string;
  section: "overview" | "tasks" | "choices";
}) {
  const base = `/projects/${id}`;
  const links = [
    { href: base, label: "개요" },
    { href: `${base}/tasks`, label: "할 일" },
    { href: `${base}/choices`, label: "고르기" },
  ];
  return (
    <SegmentedNavigation
      label="프로젝트 화면"
      links={links}
      current={section === "overview" ? base : `${base}/${section}`}
      className="mt-3 w-full"
    />
  );
}
