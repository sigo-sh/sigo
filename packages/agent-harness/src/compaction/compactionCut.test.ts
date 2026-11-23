import { describe, expect, it } from "vitest";

import { planCompactionCut, type CompactionPathRow } from "./compactionCut";

/** `rounds` 轮 user / assistant，每行 `tokens`；id `u0` / `a0` …。 */
function rounds(count: number, tokens = 100): CompactionPathRow[] {
  return Array.from({ length: count }, (_, i) => [
    { id: `u${String(i)}`, role: "user", tokens },
    { id: `a${String(i)}`, role: "assistant", tokens },
  ]).flat();
}

describe("planCompactionCut（ADR-0242 §6，不变量 1–3）", () => {
  it("尾部预算够时切到使剩下的不超过预算的最早整轮边界", () => {
    // 100 轮 × 200 = 20,000；尾部 6,000 = 最近 30 轮
    const cut = planCompactionCut(rounds(100), { runningFirstMessageIds: [], tailTokens: 6_000 });
    expect(cut).toEqual({ throughMessageId: "a69", movedRows: 140, movedTokens: 14_000 });
  });

  it("热尾没有行数下限：长行的 Run 只剩几行也按尾部预算切（SIGLA-2069）", () => {
    // 40 轮，每行 3,000（一个 Run 装着大 tool 输出）= 240,000；尾部 12,000 = 最近 2 轮（4 行）
    const cut = planCompactionCut(rounds(40, 3_000), {
      runningFirstMessageIds: [],
      tailTokens: 12_000,
    });
    expect(cut).toEqual({ throughMessageId: "a37", movedRows: 76, movedTokens: 228_000 });
  });

  it("至少保留最近一整轮：最近一轮本身超预算时整轮保留", () => {
    const path = [...rounds(60), { id: "u60", role: "user", tokens: 50_000 }];
    path.push({ id: "a60", role: "assistant", tokens: 50_000 });
    const cut = planCompactionCut(path, { runningFirstMessageIds: [], tailTokens: 10_000 });
    expect(cut).toEqual({ throughMessageId: "a59", movedRows: 120, movedTokens: 12_000 });
  });

  it("在跑 Run 及其之前最近一整轮不搬", () => {
    const path = rounds(100);
    path.push({ id: "u-run", role: "user", tokens: 100 });
    const cut = planCompactionCut(path, {
      runningFirstMessageIds: ["u-run"],
      tailTokens: 0,
    });
    // 已结算部分最近一整轮从 u99 起：u99 / a99 / u-run 留下
    expect(cut).toMatchObject({ throughMessageId: "a98", movedRows: 198 });
    const single = planCompactionCut(rounds(1), { runningFirstMessageIds: [], tailTokens: 0 });
    expect(single).toBeNull();
  });
});
