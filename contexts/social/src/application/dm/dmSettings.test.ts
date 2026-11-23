import { describe, expect, it } from "vitest";

import { DEFAULT_SOCIAL_SETTINGS, type SocialSettings } from "../../domain/socialSettings";
import { listMyBlockedUserIds, updateDmSettings } from "./dmSettings";

function memoryStore() {
  const rows = new Map<string, SocialSettings>();
  return {
    load: (userId: string) => Promise.resolve(rows.get(userId) ?? null),
    save: (userId: string, update: Partial<SocialSettings>, now: string) => {
      rows.set(userId, {
        ...(rows.get(userId) ?? { userId, ...DEFAULT_SOCIAL_SETTINGS }),
        ...update,
        updatedAt: now,
      } as SocialSettings);
      return Promise.resolve();
    },
  };
}

describe("updateDmSettings", () => {
  it("已读回执变了 ⇒ 推给全部会话；单个失败不影响已保存", async () => {
    const pushed: string[] = [];
    const after = await updateDmSettings(
      {
        store: memoryStore(),
        conversationIdsOf: () => Promise.resolve(["dm_a", "dm_b"]),
        pushReadReceipts: (id, _user, enabled) => {
          pushed.push(`${id}:${enabled}`);
          return id === "dm_a" ? Promise.reject(new Error("do down")) : Promise.resolve();
        },
      },
      "u1",
      { readReceipts: false },
      Date.parse("2026-11-18T00:00:00Z"),
    );
    expect(after.readReceipts).toBe(false);
    expect(pushed).toEqual(["dm_a:false", "dm_b:false"]);
  });

  it("回执没变 / 没传 ⇒ 不推", async () => {
    let calls = 0;
    const deps = {
      store: memoryStore(),
      conversationIdsOf: () => Promise.resolve(["dm_a"]),
      pushReadReceipts: () => {
        calls += 1;
        return Promise.resolve();
      },
    };
    await updateDmSettings(deps, "u1", { readReceipts: true }, 0);
    await updateDmSettings(deps, "u1", { dmPushPreview: false }, 0);
    expect(calls).toBe(0);
  });
});

describe("listMyBlockedUserIds", () => {
  it("只回 ID", async () => {
    const ids = await listMyBlockedUserIds(
      { list: () => Promise.resolve([{ userId: "x", createdAt: "t" }]) },
      "me",
    );
    expect(ids).toEqual(["x"]);
  });
});
