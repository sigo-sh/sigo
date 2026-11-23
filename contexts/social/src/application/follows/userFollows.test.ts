import { describe, expect, it } from "vitest";

import {
  followState,
  listFollowPage,
  SocialFollowError,
  type FollowEdge,
  type FollowRepository,
} from "./userFollows";

function setup(blocked: readonly string[] = []) {
  const edges = new Map<string, string>();
  const follows: FollowRepository = {
    async has(followerId, followeeId) {
      return edges.has(`${followerId}>${followeeId}`);
    },
    async add(followerId, followeeId, now) {
      if (!edges.has(`${followerId}>${followeeId}`)) edges.set(`${followerId}>${followeeId}`, now);
    },
    async remove(followerId, followeeId) {
      edges.delete(`${followerId}>${followeeId}`);
    },
    async list() {
      return [];
    },
    async counts() {
      return new Map();
    },
  };
  const blocks = { has: async (a: string, b: string) => blocked.includes(`${a}>${b}`) };
  return { deps: { follows, blocks }, edges };
}

describe("followState", () => {
  it("只读不写；关注 / 取关幂等", async () => {
    const { deps, edges } = setup();
    await expect(followState(deps, "a", "b")).resolves.toEqual({ userId: "b", isFollowing: false });
    for (let i = 0; i < 2; i++)
      await expect(followState(deps, "a", "b", true, 0)).resolves.toEqual({
        userId: "b",
        isFollowing: true,
      });
    expect([...edges.keys()]).toEqual(["a>b"]);
    for (let i = 0; i < 2; i++)
      await expect(followState(deps, "a", "b", false, 0)).resolves.toMatchObject({
        isFollowing: false,
      });
  });

  it("任一方向屏蔽都拒绝关注（通用 FOLLOW_UNAVAILABLE），取关不受限", async () => {
    for (const block of ["a>b", "b>a"]) {
      const { deps } = setup([block]);
      await expect(followState(deps, "a", "b", true, 0)).rejects.toMatchObject({
        code: "FOLLOW_UNAVAILABLE",
      });
      await expect(followState(deps, "a", "b", false, 0)).resolves.toMatchObject({
        isFollowing: false,
      });
    }
  });

  it("不能关注自己", async () => {
    const { deps } = setup();
    await expect(followState(deps, "a", "a", true, 0)).rejects.toBeInstanceOf(SocialFollowError);
  });
});

describe("listFollowPage", () => {
  const all: FollowEdge[] = ["p5", "p4", "p3", "p2", "p1"].map((peerId, index) => ({
    peerId,
    followedAt: `2026-11-0${5 - index}T00:00:00.000Z`,
  }));
  const list = async (_: string, __: string, limit: number, after: FollowEdge | null) => {
    const start = after ? all.findIndex((edge) => edge.peerId === after.peerId) + 1 : 0;
    return all.slice(start, start + limit);
  };
  const visible = (hidden: readonly string[]) => async (ids: readonly string[]) =>
    new Map(ids.filter((id) => !hidden.includes(id)).map((id) => [id, { id }]));

  it("按页切，最后一页游标为 null", async () => {
    const first = await listFollowPage({ list }, visible([]), "u", "following", 2, null);
    expect(first.items.map((item) => item.user.id)).toEqual(["p5", "p4"]);
    expect(first.next?.peerId).toBe("p4");
    const last = await listFollowPage({ list }, visible([]), "u", "following", 3, first.next);
    expect(last.items.map((item) => item.user.id)).toEqual(["p3", "p2", "p1"]);
    expect(last.next).toBeNull();
  });

  it("被隐藏的对端补读填满本页，游标落在最后读到的边上", async () => {
    const page = await listFollowPage({ list }, visible(["p4"]), "u", "following", 2, null);
    expect(page.items.map((item) => item.user.id)).toEqual(["p5", "p3"]);
    expect(page.next?.peerId).toBe("p3");
  });
});
