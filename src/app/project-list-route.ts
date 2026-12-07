import "server-only";
import { readProject } from "@/entities/project/index.server";

export async function legacyChoicePath(projectId: string, listId: string) {
  try {
    const data = await readProject(projectId);
    const choiceId = data.lists.find((row) => row.id === listId)?.choice_id;
    return choiceId ? `/projects/${projectId}/choices/${choiceId}` : null;
  } catch {
    return null;
  }
}
