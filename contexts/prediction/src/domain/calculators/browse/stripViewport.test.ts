/**
 * stripViewport —— **Viewport origin 该不该移、移到哪**（PRD D3）。
 *
 * 🔴 本层的核心断言是「**同一原点、不同锚 ⇒ 四段切片输出逐字恒等**」：这就是「点哪激活哪、行不动」
 * 在域层的完整证明——判据落在**下游后果**（行上真排了什么）而不是切片区间常量，
 * 否则闸就成了对自己钉死的常量的同义反复，恒绿（本仓有前科）。
 *
 * 边缘推进那两条同理：不断言「原点 index ±1」，而是断言**推完之后行上排的 8 格是什么、锚落在第几格**。
 */
import { describe, expect, it } from "vitest";

import {
  sliceInstanceChips,
  sliceInstanceMoreMenu,
  sliceInstancePastMenu,
  sliceInstancePills,
  type WindowInstance,
} from "../../value-objects/seriesWindows";
import { resolveStripViewportOrigin } from "./stripViewport";

describe("resolveStripViewportOrigin —— 视口原点三分支（票 01 / PRD D3）", () => {
  const WINDOW_MS = 300_000;
  const BASE_END_MS = Date.parse("2026-07-28T00:05:00Z");
  function instance(index: number): WindowInstance {
    return {
      slug: `w${index}`,
      endMs: BASE_END_MS + index * WINDOW_MS,
      outcome: null,
      closed: true,
    };
  }
  /** 端点一发的最大形状：25 格（`WINDOW_SIBLING_RANGE` ±12）。 */
  const series = Array.from({ length: 25 }, (_, i) => instance(i));
  /** 原点 `w12` 时行上可见的 8 格 = pill `w6..w9` + chip `w10..w13`。 */
  const ORIGIN = "w12";
  const VISIBLE = ["w6", "w7", "w8", "w9", "w10", "w11", "w12", "w13"] as const;

  function resolve(previousOriginSlug: string | null, anchorSlug: string): string {
    return resolveStripViewportOrigin({ instances: series, previousOriginSlug, anchorSlug }).slug;
  }
  /** 这次判断落在哪个分支——窄屏那条带按它分「居中」与「最小滚动」两档（票 03 / PRD D9）。 */
  function movementOf(previousOriginSlug: string | null, anchorSlug: string): string {
    return resolveStripViewportOrigin({ instances: series, previousOriginSlug, anchorSlug })
      .movement;
  }
  /** 四段切片的完整输出——**行上排了什么**的唯一可观察形态。 */
  function rowOf(originSlug: string, instances: readonly WindowInstance[] = series): string[][] {
    return [
      sliceInstancePastMenu(instances, originSlug).map((w) => w.slug),
      sliceInstancePills(instances, originSlug).map((w) => w.slug),
      sliceInstanceChips(instances, originSlug).map((w) => w.slug),
      sliceInstanceMoreMenu(instances, originSlug).map((w) => w.slug),
    ];
  }

  it("首次（还没有原点）⇒ 原点 = 锚", () => {
    expect(resolve(null, "w12")).toBe("w12");
    expect(resolve(null, "w3")).toBe("w3");
  });

  it("锚 = 原点（刚落地那一帧）⇒ 原点不变", () => {
    expect(resolve(ORIGIN, "w12")).toBe("w12");
  });

  it("锚落在可见 8 格内、且不在最外侧 ⇒ 原点不变（这就是「点哪激活哪」）", () => {
    for (const anchor of VISIBLE.slice(1, -1)) {
      expect(resolve(ORIGIN, anchor)).toBe(ORIGIN);
    }
  });

  it("🔴 同一原点、不同锚 ⇒ 四段切片输出**逐字恒等**（「行不动」的域层证明）", () => {
    const baseline = rowOf(ORIGIN);
    // 逐个把锚挪到行上每一格（不含两端，那两格归边缘推进管）——行上排的东西一个字都不许变。
    for (const anchor of VISIBLE.slice(1, -1)) {
      expect(rowOf(resolve(ORIGIN, anchor))).toEqual(baseline);
    }
  });

  it("锚落到**最左**那一格 ⇒ 原点朝过去推 1 格（锚退到外数第 2 格）", () => {
    const next = resolve(ORIGIN, "w6");
    expect(next).toBe("w11");
    // 推完之后锚在新行上的位置 = 外数第 2 格。
    const row = [...sliceInstancePills(series, next), ...sliceInstanceChips(series, next)];
    expect(row.map((w) => w.slug)).toEqual(["w5", "w6", "w7", "w8", "w9", "w10", "w11", "w12"]);
    expect(row[1]!.slug).toBe("w6");
  });

  it("锚落到**最右**那一格 ⇒ 原点朝未来推 1 格（锚退到外数第 2 格）", () => {
    const next = resolve(ORIGIN, "w13");
    expect(next).toBe("w13");
    const row = [...sliceInstancePills(series, next), ...sliceInstanceChips(series, next)];
    expect(row.map((w) => w.slug)).toEqual(["w7", "w8", "w9", "w10", "w11", "w12", "w13", "w14"]);
    expect(row[row.length - 2]!.slug).toBe("w13");
  });

  it("🔴 边缘**连推**：每次只走 1 格、方向单调（一格一格无限走的能力）", () => {
    let origin = ORIGIN;
    const forward: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const rightmost = sliceInstanceChips(series, origin).at(-1)!.slug;
      origin = resolve(origin, rightmost);
      forward.push(origin);
    }
    expect(forward).toEqual(["w13", "w14", "w15"]);

    origin = ORIGIN;
    const backward: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const leftmost = sliceInstancePills(series, origin)[0]!.slug;
      origin = resolve(origin, leftmost);
      backward.push(origin);
    }
    expect(backward).toEqual(["w11", "w10", "w9"]);
  });

  it("锚落在可见 8 格**之外**（下拉里选 / 深链 / `Go to live` 越界）⇒ 原点 = 锚", () => {
    expect(resolve(ORIGIN, "w2")).toBe("w2");
    expect(resolve(ORIGIN, "w20")).toBe("w20");
  });

  it("🔴 已经到返回集尽头 ⇒ **不再推**（外面没有更多窗可露出来，推了只是白挪一格）", () => {
    // 原点 w23 ⇒ chip 段最右就是 w24 = 全集最后一格。
    expect(sliceInstanceChips(series, "w23").at(-1)!.slug).toBe("w24");
    expect(resolve("w23", "w24")).toBe("w23");
    // 原点 w5 ⇒ pill 段最左就是 w0 = 全集第一格。
    expect(sliceInstancePills(series, "w5")[0]!.slug).toBe("w0");
    expect(resolve("w5", "w0")).toBe("w5");
  });

  it("上一次的原点不在返回集里（换了 cadence / 端点换了一批）⇒ 原点 = 锚", () => {
    expect(resolve("nope", "w7")).toBe("w7");
  });

  it("锚不在返回集里 ⇒ 原点 = 锚（四段随之为空，整行安静地不出现）", () => {
    expect(resolve(ORIGIN, "nope")).toBe("nope");
    expect(rowOf("nope")).toEqual([[], [], [], []]);
  });

  it("缺格：位置口径按**返回集里的名次**数，与四段切片一致（D8b）", () => {
    const sparse = [series[0]!, series[3]!, series[7]!, series[9]!, series[10]!, series[12]!];
    // 只有 6 格 ⇒ 原点 w12 的可见段就是全集本身，最左 w0、最右 w12。
    const input = { instances: sparse, previousOriginSlug: ORIGIN };
    expect(resolveStripViewportOrigin({ ...input, anchorSlug: "w9" }).slug).toBe(ORIGIN);
    // 两端都到尽头 ⇒ 不推。
    expect(resolveStripViewportOrigin({ ...input, anchorSlug: "w0" }).slug).toBe(ORIGIN);
    expect(resolveStripViewportOrigin({ ...input, anchorSlug: "w12" }).slug).toBe(ORIGIN);
  });

  it("乱序输入按 endMs 归位（不信上游顺序）", () => {
    const shuffled = [...series].reverse();
    expect(
      resolveStripViewportOrigin({
        instances: shuffled,
        previousOriginSlug: ORIGIN,
        anchorSlug: "w6",
      }).slug,
    ).toBe("w11");
  });

  /**
   * `movement` 存在的唯一理由：窄屏那条横滚带要按**位移理由**分两档
   * （视口重算 ⇒ 居中；普通点击 / 边缘推进 ⇒ 最小滚动，票 03 / PRD D9）。
   *
   * 🔴 **不许让壳自己从 `slug` 反推分支**（「新原点 === 锚 ⇒ 是重算」那种）：那是把这条规则
   * 抄第二份，而两份错位的表现是「带有时居中有时不居中」——最难复现的那类。
   */
  it("🔴 movement 报出这次落在哪个分支（窄屏两档滚动的判据）", () => {
    expect(movementOf(null, "w12")).toBe("reset");
    // 点行上中间一格：原点不动。
    expect(movementOf(ORIGIN, "w9")).toBe("hold");
    // 点最外侧：推 1 格。
    expect(movementOf(ORIGIN, "w6")).toBe("advance");
    expect(movementOf(ORIGIN, "w13")).toBe("advance");
    // 下拉里选一条 / 深链：视口重算。
    expect(movementOf(ORIGIN, "w2")).toBe("reset");
  });

  it("🔴 原点没有真的换 ⇒ movement 恒 `hold`（它描述的是位移，不是分支名）", () => {
    // 落地那一帧（锚 = 原点）：走的是「可见段内」分支，但一格都没动。
    expect(movementOf(ORIGIN, ORIGIN)).toBe("hold");
    // 到尽头不再推：走的是边缘分支，同样一格都没动。
    expect(movementOf("w23", "w24")).toBe("hold");
    // 🔴 壳按 `hold` 决定「不写 state」⇒ 这条一旦漂成 `reset`，空集那一帧会自己给自己
    //    递增视口世代 ⇒ 渲染期 setState 无限循环。
    expect(
      resolveStripViewportOrigin({ instances: [], previousOriginSlug: "w12", anchorSlug: "w12" })
        .movement,
    ).toBe("hold");
  });
});
