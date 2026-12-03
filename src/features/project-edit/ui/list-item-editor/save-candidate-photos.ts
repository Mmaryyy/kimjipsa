import type { DraftPhoto } from "./CandidatePhotoEditor";

export async function saveCandidatePhotos(
  photos: DraftPhoto[],
  storedIds: Set<string>,
  actions: {
    remove: (id: string) => Promise<unknown>;
    upload: (file: File, id: string) => Promise<string>;
    reorder: (ids: string[]) => Promise<unknown>;
    onProgress: (photos: DraftPhoto[]) => void;
  },
) {
  const desired = new Set(photos.map(({ id }) => id));
  for (const id of storedIds) {
    if (desired.has(id)) continue;
    await actions.remove(id);
    storedIds.delete(id);
  }

  const draft = [...photos];
  for (const [index, photo] of draft.entries()) {
    if (!photo.file) continue;
    let id: string;
    try {
      id = await actions.upload(photo.file, photo.id);
    } catch (error) {
      draft[index] = { ...photo, failed: true };
      actions.onProgress([...draft]);
      throw error;
    }
    storedIds.add(id);
    draft[index] = { id };
    actions.onProgress([...draft]);
  }

  const ids = draft.map(({ id }) => id);
  if ([...storedIds].some((id, index) => id !== ids[index])) {
    await actions.reorder(ids);
    storedIds.clear();
    for (const id of ids) storedIds.add(id);
  }
}
