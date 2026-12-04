import "server-only";
import { readProject } from "@/entities/project/index.server";

export async function legacyChoicePath(projectId: string, listId: string) {
  try {
    const data = await readProject(projectId);
    const choice = data.decisions.find(
      (row) => row.candidate_list_id === listId,
    );
    return choice ? `/projects/${projectId}/choices/${choice.id}` : null;
  } catch {
    return null;
  }
}
