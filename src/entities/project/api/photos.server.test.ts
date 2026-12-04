// @vitest-environment node
import { expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => {
  const id = "00000000-0000-4000-8000-000000000001";
  const rpc = vi.fn().mockResolvedValue({ data: id, error: null });
  const upload = vi.fn().mockResolvedValue({ error: { statusCode: "409" } });
  const query = {
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
  };
  return {
    id,
    rpc,
    upload,
    client: {
      rpc,
      from: () => ({ select: () => query }),
      storage: { from: () => ({ upload }) },
    },
  };
});
vi.mock("server-only", () => ({}));
vi.mock("./server", () => ({
  projectContext: async () => ({ client: mocks.client, familyId: mocks.id }),
  projectWriteErrors: { photo_upload_failed: [400, "사진 실패"] },
}));
vi.mock("@/shared/server", () => ({
  mockContext: async () => null,
  mockJson: vi.fn(),
  throwDatabaseError: (error: unknown) => {
    if (error) throw error;
  },
}));
import { saveProjectPhoto } from "./photos.server";
it.each([
  { statusCode: "409" },
  { status: 409 },
  { code: "ResourceAlreadyExists" },
])("기존 객체 오류 %j는 finalize로 두 객체를 확인한다", async (error) => {
  mocks.rpc.mockClear();
  mocks.upload.mockResolvedValue({ error });
  const body = new FormData();
  for (const key of ["projectId", "listId", "id", "uploadId"])
    body.set(key, mocks.id);
  const blob = new Blob([new Uint8Array([255, 216, 255, 217])], {
    type: "image/jpeg",
  });
  body.set("original", blob, "photo.jpg");
  body.set("thumb", blob, "thumb.jpg");
  await expect(
    saveProjectPhoto(
      new Request("http://localhost/api/projects/photos", {
        method: "POST",
        body,
      }),
    ),
  ).resolves.toEqual({ id: mocks.id });
  expect(mocks.rpc.mock.calls.map(([, args]) => args.payload.action)).toEqual([
    "reserve_list_photo",
    "finalize_list_photo",
  ]);
});
