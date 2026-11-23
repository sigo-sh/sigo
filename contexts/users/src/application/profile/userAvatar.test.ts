import { describe, expect, it, vi } from "vitest";

import { UserError } from "../../domain/userError";
import type { UserRepository } from "../../domain/userRepository";
import { AVATAR_MAX_BYTES } from "../../domain/userRules";
import type { AvatarStore } from "../ports";
import { removeUserAvatar, uploadUserAvatar } from "./userAvatar";

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3);
const JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 16);
const NOW = Date.parse("2026-11-04T00:00:00.000Z");
const PROFILE = { userId: "u1" };

function harness(replaceAvatar: UserRepository["replaceAvatar"]) {
  const calls: string[] = [];
  const repo = {
    findUser: vi.fn(async () => PROFILE),
    replaceAvatar: vi.fn(async (...args: Parameters<UserRepository["replaceAvatar"]>) => {
      calls.push("replace");
      return replaceAvatar(...args);
    }),
  } as unknown as UserRepository;
  const store: AvatarStore = {
    put: vi.fn(async () => {
      calls.push("put");
    }),
    delete: vi.fn(async (key: string) => {
      calls.push(`delete:${key}`);
    }),
    deleteAllFor: vi.fn(async () => undefined),
    avatarUrlOf: (key) => `https://m/${key}`,
  };
  return { repo, store, calls };
}

describe("uploadUserAvatar", () => {
  it("先写新对象、再写库、最后删旧对象", async () => {
    const { repo, store, calls } = harness(async () => "avatars/u1/old.webp");
    await uploadUserAvatar(repo, store, "u1", PNG, NOW);
    expect(calls).toEqual(["put", "replace", "delete:avatars/u1/old.webp"]);
    const key = vi.mocked(store.put).mock.calls[0]?.[0];
    expect(key).toMatch(/^avatars\/u1\/[0-9a-f-]{36}\.png$/);
    expect(vi.mocked(store.put).mock.calls[0]?.[2]).toBe("image/png");
  });

  it("库写失败时清掉刚写的新对象并抛出，不动旧对象", async () => {
    const { repo, store, calls } = harness(async () => {
      throw new Error("d1 down");
    });
    await expect(uploadUserAvatar(repo, store, "u1", PNG, NOW)).rejects.toThrow("d1 down");
    expect(calls[0]).toBe("put");
    expect(calls[2]).toMatch(/^delete:avatars\/u1\//);
    expect(calls).toHaveLength(3);
  });

  it("JPG 魔数写成 .jpg 与 image/jpeg", async () => {
    const { repo, store } = harness(async () => null);
    await uploadUserAvatar(repo, store, "u1", JPEG, NOW);
    expect(vi.mocked(store.put).mock.calls[0]?.[0]).toMatch(/^avatars\/u1\/[0-9a-f-]{36}\.jpg$/);
    expect(vi.mocked(store.put).mock.calls[0]?.[1]).toBe(JPEG);
    expect(vi.mocked(store.put).mock.calls[0]?.[2]).toBe("image/jpeg");
  });

  it("恰好 2 MB 可以写入；空正文是 VALIDATION_ERROR 且不再写对象", async () => {
    const { repo, store } = harness(async () => null);
    const exact = new Uint8Array(AVATAR_MAX_BYTES);
    exact.set(JPEG);
    await uploadUserAvatar(repo, store, "u1", exact, NOW);
    expect(store.put).toHaveBeenCalledOnce();
    await expect(uploadUserAvatar(repo, store, "u1", new Uint8Array(), NOW)).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    expect(store.put).toHaveBeenCalledOnce();
  });

  it("删旧对象失败仍返回资料（库已指向新 key，旧对象留给 deleteAllFor）", async () => {
    const { repo, store } = harness(async () => "avatars/u1/old.webp");
    vi.mocked(store.delete).mockRejectedValueOnce(new Error("r2 delete down"));
    await expect(uploadUserAvatar(repo, store, "u1", PNG, NOW)).resolves.toEqual(PROFILE);
    expect(store.delete).toHaveBeenCalledWith("avatars/u1/old.webp");
  });

  it("超 2 MB → PAYLOAD_TOO_LARGE；魔数不符 → UNSUPPORTED_IMAGE_TYPE；都不碰存储", async () => {
    const { repo, store } = harness(async () => null);
    await expect(
      uploadUserAvatar(repo, store, "u1", new Uint8Array(AVATAR_MAX_BYTES + 1), NOW),
    ).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    await expect(
      uploadUserAvatar(repo, store, "u1", new TextEncoder().encode("GIF89a"), NOW),
    ).rejects.toBeInstanceOf(UserError);
    expect(store.put).not.toHaveBeenCalled();
  });
});

describe("removeUserAvatar", () => {
  it("回默认并删旧对象；没有旧对象也成功（幂等）", async () => {
    const first = harness(async () => "avatars/u1/old.png");
    await removeUserAvatar(first.repo, first.store, "u1", NOW);
    expect(first.calls).toEqual(["replace", "delete:avatars/u1/old.png"]);
    const second = harness(async () => null);
    await expect(removeUserAvatar(second.repo, second.store, "u1", NOW)).resolves.toBeDefined();
    expect(second.store.delete).not.toHaveBeenCalled();
  });
});
