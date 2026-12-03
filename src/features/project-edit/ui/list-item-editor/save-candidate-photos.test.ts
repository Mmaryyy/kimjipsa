import { expect, it, vi } from "vitest";
import type { DraftPhoto } from "./CandidatePhotoEditor";
import { saveCandidatePhotos } from "./save-candidate-photos";

it("성공한 사진을 다시 올리지 않고 남은 사진과 요청한 순서를 저장한다", async () => {
  const first = new File(["a"], "first.jpg", { type: "image/jpeg" });
  const second = new File(["b"], "second.jpg", { type: "image/jpeg" });
  let draft: DraftPhoto[] = [
    { id: "first", file: first },
    { id: "kept" },
    { id: "second", file: second },
  ];
  const stored = new Set(["removed", "kept"]);
  const actions = {
    remove: vi.fn().mockResolvedValue(undefined),
    upload: vi
      .fn<(file: File, id: string) => Promise<string>>()
      .mockResolvedValueOnce("first")
      .mockRejectedValueOnce(new Error("연결 끊김"))
      .mockResolvedValueOnce("second"),
    reorder: vi.fn().mockResolvedValue(undefined),
    onProgress: (photos: DraftPhoto[]) => {
      draft = photos;
    },
  };

  await expect(saveCandidatePhotos(draft, stored, actions)).rejects.toThrow(
    "연결 끊김",
  );
  expect(draft).toEqual([
    { id: "first" },
    { id: "kept" },
    { id: "second", file: second, failed: true },
  ]);
  expect(actions.reorder).not.toHaveBeenCalled();

  await saveCandidatePhotos(draft, stored, actions);
  expect(actions.remove).toHaveBeenCalledExactlyOnceWith("removed");
  expect(actions.upload.mock.calls).toEqual([
    [first, "first"],
    [second, "second"],
    [second, "second"],
  ]);
  expect(actions.reorder).toHaveBeenCalledExactlyOnceWith([
    "first",
    "kept",
    "second",
  ]);
});
