import { describe, expect, it } from "vitest";

import { furthestArchiveCut, planArchiveCut } from "./threadArchive";

/** 热尾路径：u0 a1 u2 a3 …（偶数 user、奇数 assistant），共 `count` 行。 */
function path(count: number): { id: string; role: "user" | "assistant" }[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `m${String(i)}`,
    role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
  }));
}

describe("planArchiveCut（ADR-0242 不变量 1–3：切点只落在已结算 Run 边界、至少保留最近一整轮）", () => {
  it("切到 m9（含）：搬 m0–m9，边界是 m10 这条 user 行", () => {
    expect(
      planArchiveCut(path(100), { throughMessageId: "m9", runningFirstMessageIds: [] }),
    ).toEqual({
      ok: true,
      moveIds: ["m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9"],
      boundaryId: "m10",
    });
  });

  it("边界不是 user 行（切在一轮中间）→ 拒绝 not_run_boundary", () => {
    expect(
      planArchiveCut(path(100), { throughMessageId: "m8", runningFirstMessageIds: [] }),
    ).toEqual({ ok: false, reason: "not_run_boundary" });
  });

  it("要搬的行里有在跑 Run 的用户行 → 拒绝 cut_in_running_run；边界恰是在跑 Run 首行可以搬", () => {
    expect(
      planArchiveCut(path(100), { throughMessageId: "m9", runningFirstMessageIds: ["m4"] }),
    ).toEqual({ ok: false, reason: "cut_in_running_run" });
    expect(
      planArchiveCut(path(100), { throughMessageId: "m9", runningFirstMessageIds: ["m10"] }),
    ).toMatchObject({ ok: true, boundaryId: "m10" });
  });

  it("在跑 Run 的首行不在热尾里（已不在路径上）不挡", () => {
    expect(
      planArchiveCut(path(100), { throughMessageId: "m9", runningFirstMessageIds: ["gone"] }),
    ).toMatchObject({ ok: true });
  });

  it("没有行数下限：只剩最近一整轮也可以搬（SIGLA-2069）；连最近一轮也搬 → 拒绝 cuts_latest_round", () => {
    // 100 行，切到 m97（含）只留 m98 / m99 这一轮
    expect(
      planArchiveCut(path(100), { throughMessageId: "m97", runningFirstMessageIds: [] }),
    ).toMatchObject({ ok: true, boundaryId: "m98" });
    // 101 行，叶子 m100 是 user：最近一轮 = m100，切到 m99 可以，切到 m100 把叶子也搬走
    expect(
      planArchiveCut(path(101), { throughMessageId: "m99", runningFirstMessageIds: [] }),
    ).toMatchObject({ ok: true, boundaryId: "m100" });
    expect(
      planArchiveCut(path(101), { throughMessageId: "m100", runningFirstMessageIds: [] }),
    ).toEqual({ ok: false, reason: "cuts_latest_round" });
  });

  it("切点不在热尾里 → 拒绝 not_in_hot_path", () => {
    expect(
      planArchiveCut(path(100), { throughMessageId: "nope", runningFirstMessageIds: [] }),
    ).toEqual({ ok: false, reason: "not_in_hot_path" });
  });
});

describe("furthestArchiveCut：守住同样约束时能切到的最后一行", () => {
  it("没有在跑 Run：切到最近一整轮之前（热尾不留行数下限，SIGLA-2069）", () => {
    expect(furthestArchiveCut(path(100), [])).toBe("m97");
    expect(furthestArchiveCut(path(101), [])).toBe("m99");
  });

  it("在跑 Run 的首行在更前面：切点退到它之前", () => {
    expect(furthestArchiveCut(path(200), ["m20"])).toBe("m19");
  });

  it("只有一轮 / 没有可用边界 → null", () => {
    expect(furthestArchiveCut(path(2), [])).toBeNull();
    expect(furthestArchiveCut(path(200), ["m0"])).toBeNull();
  });
});
