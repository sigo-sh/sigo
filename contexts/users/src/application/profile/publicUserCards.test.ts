import { describe, expect, it, vi } from "vitest";

import type { UserCardRecord } from "../../domain/user.types";
import type { UserRepository } from "../../domain/userRepository";
import { findPublicUserCards } from "./publicUserCards";

const alice: UserCardRecord = {
  userId: "alice",
  username: "alice",
  displayName: "Alice",
  avatarKind: "upload",
  avatarKey: "avatars/alice/1.webp",
  badge: "verified",
  deactivatedAt: null,
};
const gone: UserCardRecord = {
  userId: "gone",
  username: "gone",
  displayName: "Gone",
  avatarKind: "preset",
  avatarKey: "preset_02",
  badge: "official",
  deactivatedAt: "2026-11-01T00:00:00.000Z",
};

function repoOf(records: readonly UserCardRecord[]) {
  const findUserCards = vi.fn((ids: readonly string[]) =>
    Promise.resolve(records.filter((record) => ids.includes(record.userId))),
  );
  return { repo: { findUserCards } as unknown as UserRepository, findUserCards };
}

describe("findPublicUserCards", () => {
  it("按输入顺序返回、去重，查不到的 ID 不出现", async () => {
    const { repo, findUserCards } = repoOf([alice, gone]);
    const cards = await findPublicUserCards(repo, ["gone", "missing", "alice", "gone"]);
    expect(cards.map((card) => card.userId)).toEqual(["gone", "alice"]);
    expect(findUserCards).toHaveBeenCalledWith(["gone", "missing", "alice"]);
  });

  it("只露出公开字段", async () => {
    const { repo } = repoOf([alice]);
    expect(await findPublicUserCards(repo, ["alice"])).toEqual([
      {
        userId: "alice",
        username: "alice",
        displayName: "Alice",
        avatarKind: "upload",
        avatarKey: "avatars/alice/1.webp",
        badge: "verified",
        deactivated: false,
      },
    ]);
  });

  it("已注销用户的资料隐藏，只留 ID 与注销标记", async () => {
    const { repo } = repoOf([gone]);
    expect(await findPublicUserCards(repo, ["gone"])).toEqual([
      {
        userId: "gone",
        username: null,
        displayName: null,
        avatarKind: "preset",
        avatarKey: "default",
        badge: "none",
        deactivated: true,
      },
    ]);
  });

  it("空输入不查库", async () => {
    const { repo, findUserCards } = repoOf([alice]);
    expect(await findPublicUserCards(repo, [])).toEqual([]);
    expect(findUserCards).not.toHaveBeenCalled();
  });
});
