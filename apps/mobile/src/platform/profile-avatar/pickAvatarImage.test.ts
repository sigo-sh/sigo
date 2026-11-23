import { beforeEach, describe, expect, it, vi } from "vitest";

import { AVATAR_MAX_BYTES } from "@sigla/users/shell";

import { pickAvatarImage } from "./pickAvatarImage";

const mocks = vi.hoisted(() => ({
  launch: vi.fn(),
  manipulate: vi.fn(),
  fileSize: 100_000,
}));

vi.mock("expo-image-picker", () => ({ launchImageLibraryAsync: mocks.launch }));
vi.mock("expo-image-manipulator", () => ({
  ImageManipulator: { manipulate: mocks.manipulate },
  SaveFormat: { WEBP: "webp" },
}));

/** 链式 manipulator 替身：记录 crop / resize 入参，最后一级 render 出带 saveAsync 的 ref。 */
function chain(width: number, height: number) {
  const calls: { crop?: unknown; resize?: unknown } = {};
  const saveAsync = vi.fn(async () => ({ uri: "file:///out.webp", width: 0, height: 0 }));
  mocks.manipulate
    .mockReturnValueOnce({ renderAsync: async () => ({ width, height }) })
    .mockReturnValueOnce({
      crop(rect: unknown) {
        calls.crop = rect;
        return this;
      },
      resize(size: unknown) {
        calls.resize = size;
        return this;
      },
      renderAsync: async () => ({ saveAsync }),
    });
  return { calls, saveAsync };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.manipulate.mockReset();
  mocks.fileSize = 100_000;
  vi.stubGlobal("fetch", async () => ({
    // RN fetch 从文件 URI 取回的 Blob，type 不可信（这里故意给空）。
    blob: async () => new Blob([new Uint8Array(mocks.fileSize)]),
  }));
  mocks.launch.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///in.heic" }] });
});

describe("pickAvatarImage", () => {
  it("取消选图 = canceled，不碰处理链", async () => {
    mocks.launch.mockResolvedValue({ canceled: true, assets: null });
    expect(await pickAvatarImage()).toEqual({ kind: "canceled" });
    expect(mocks.manipulate).not.toHaveBeenCalled();
  });

  it("选图抛错 = failed", async () => {
    mocks.launch.mockRejectedValue(new Error("boom"));
    expect(await pickAvatarImage()).toEqual({ kind: "failed" });
  });

  it("按渲染后的真实宽高居中方裁并缩到 512，产出 image/webp Blob", async () => {
    const { calls, saveAsync } = chain(3000, 4000);
    const outcome = await pickAvatarImage();
    expect(calls.crop).toEqual({ originX: 0, originY: 500, width: 3000, height: 3000 });
    expect(calls.resize).toEqual({ width: 512 });
    expect(saveAsync).toHaveBeenCalledWith({ format: "webp", compress: 0.9 });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.image.type).toBe("image/webp");
    expect(outcome.image.size).toBe(100_000);
  });

  it("小图不放大", async () => {
    const { calls } = chain(300, 300);
    await pickAvatarImage();
    expect(calls.resize).toEqual({ width: 300 });
  });

  it("处理后超过 2 MB = tooLarge，不产出 Blob", async () => {
    chain(1000, 1000);
    mocks.fileSize = AVATAR_MAX_BYTES + 1;
    expect(await pickAvatarImage()).toEqual({ kind: "tooLarge" });
  });

  it("解码 / 编码失败 = failed", async () => {
    mocks.manipulate.mockReturnValueOnce({
      renderAsync: async () => {
        throw new Error("decode");
      },
    });
    expect(await pickAvatarImage()).toEqual({ kind: "failed" });
  });
});
