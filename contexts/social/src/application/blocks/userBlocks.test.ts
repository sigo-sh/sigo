import { describe, expect, it } from "vitest";

import {
  blockState,
  isBlockedEitherWay,
  SocialBlockError,
  type BlockDependencies,
} from "./userBlocks";

function setup() {
  const blocks = new Set<string>();
  const writes: string[] = [];
  const deps: BlockDependencies = {
    blocks: {
      async has(blockerId, blockedId) {
        return blocks.has(`${blockerId}>${blockedId}`);
      },
      async add(blockerId, blockedId) {
        blocks.add(`${blockerId}>${blockedId}`);
        writes.push(`${blockerId}>${blockedId}`);
      },
      async remove(blockerId, blockedId) {
        blocks.delete(`${blockerId}>${blockedId}`);
      },
      async list() {
        return [];
      },
    },
  };
  return { deps, blocks, writes };
}

describe("blockState", () => {
  it("只读不写，未屏蔽为 false", async () => {
    const { deps, writes } = setup();
    await expect(blockState(deps, "a", "b")).resolves.toEqual({ userId: "b", isBlocked: false });
    expect(writes).toEqual([]);
  });

  it("屏蔽写记录（清关注在同一 batch，归仓储），且只读到屏蔽者自己的方向", async () => {
    const { deps, blocks } = setup();
    await expect(blockState(deps, "a", "b", true)).resolves.toEqual({
      userId: "b",
      isBlocked: true,
    });
    expect(blocks).toEqual(new Set(["a>b"]));
    // 被屏蔽方看自己对屏蔽者的状态恒为 false，不泄露被屏蔽。
    await expect(blockState(deps, "b", "a")).resolves.toEqual({ userId: "a", isBlocked: false });
  });

  it("重复屏蔽幂等，每次都重跑写入（含关注清理）", async () => {
    const { deps, writes } = setup();
    await blockState(deps, "a", "b", true);
    await blockState(deps, "a", "b", true);
    expect(writes).toEqual(["a>b", "a>b"]);
  });

  it("取消屏蔽幂等，不动关注", async () => {
    const { deps, writes } = setup();
    await blockState(deps, "a", "b", true);
    await expect(blockState(deps, "a", "b", false)).resolves.toEqual({
      userId: "b",
      isBlocked: false,
    });
    await expect(blockState(deps, "a", "b", false)).resolves.toMatchObject({ isBlocked: false });
    expect(writes).toHaveLength(1);
  });

  it("不能屏蔽自己", async () => {
    const { deps } = setup();
    await expect(blockState(deps, "a", "a", true)).rejects.toBeInstanceOf(SocialBlockError);
  });
});

describe("isBlockedEitherWay", () => {
  it("任一方向屏蔽都算", async () => {
    const { deps } = setup();
    await blockState(deps, "a", "b", true);
    await expect(isBlockedEitherWay(deps.blocks, "a", "b")).resolves.toBe(true);
    await expect(isBlockedEitherWay(deps.blocks, "b", "a")).resolves.toBe(true);
    await expect(isBlockedEitherWay(deps.blocks, "a", "c")).resolves.toBe(false);
  });
});
