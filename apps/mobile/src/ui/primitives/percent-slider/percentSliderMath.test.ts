import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  clampPercent,
  notchInBand,
  PERCENT_NOTCHES,
  positionToPercent,
  snapToNotch,
} from "./percentSliderMath";

describe("positionToPercent — px → 百分比", () => {
  // 轨道：width=200，gestureX 相对轨道左缘（原点 0）→ 每 2px = 1%。
  it("轨道左端 → 0", () => {
    expect(positionToPercent(0, 200)).toBe(0);
  });

  it("轨道右端 → 100", () => {
    expect(positionToPercent(200, 200)).toBe(100);
  });

  it("轨道中点 → 50", () => {
    expect(positionToPercent(100, 200)).toBe(50);
  });

  it("越左边界（gestureX < 0）→ 钳到 0", () => {
    expect(positionToPercent(-30, 200)).toBe(0);
  });

  it("越右边界（gestureX > width）→ 钳到 100", () => {
    expect(positionToPercent(260, 200)).toBe(100);
  });

  it("四舍五入到整数", () => {
    // (3/200)*100 = 1.5 → round → 2
    expect(positionToPercent(3, 200)).toBe(2);
  });

  it("trackWidth <= 0 防御 → 0（避免除零 NaN）", () => {
    expect(positionToPercent(50, 0)).toBe(0);
    expect(positionToPercent(50, -10)).toBe(0);
  });
});

describe("snapToNotch — 档位吸附", () => {
  it("阈值内吸附到最近档位", () => {
    expect(snapToNotch(23)).toBe(25);
    expect(snapToNotch(52)).toBe(50);
    expect(snapToNotch(2)).toBe(0);
    expect(snapToNotch(97)).toBe(100);
  });

  it("阈值外不吸附（保留原值）", () => {
    // 默认阈值 6：40 距最近档(25/50)均 >6 → 不动
    expect(snapToNotch(40)).toBe(40);
  });

  it("恰好落在档位上 → 不变", () => {
    for (const n of PERCENT_NOTCHES) {
      expect(snapToNotch(n)).toBe(n);
    }
  });

  it("可自定义阈值", () => {
    expect(snapToNotch(40, PERCENT_NOTCHES, 12)).toBe(50); // 50-40=10 ≤ 12 → 吸附
    expect(snapToNotch(40, PERCENT_NOTCHES, 3)).toBe(40); // 距最近 >3 → 不动
  });
});

describe("clampPercent — 严格越界守卫（防渲染期同值 setState 死循环）", () => {
  it("区间内返回完全相同的值（=== 全等，调用方据此不触发 setState）", () => {
    // 关键不变量：v ∈ [0,100] ⇒ clampPercent(v) === v。
    // 渲染期守卫写 `if (clampPercent(v) !== v) onChange(...)`，区间内永不为真 → 无死循环。
    for (const v of [0, 1, 25, 50, 99, 100]) {
      expect(clampPercent(v)).toBe(v);
    }
  });

  it("严格小于 0 → 钳到 0（新值 ≠ 旧值）", () => {
    expect(clampPercent(-0.0001)).toBe(0);
    expect(clampPercent(-50)).toBe(0);
    expect(clampPercent(-50) !== -50).toBe(true);
  });

  it("严格大于 100 → 钳到 100（新值 ≠ 旧值）", () => {
    expect(clampPercent(100.0001)).toBe(100);
    expect(clampPercent(150)).toBe(100);
    expect(clampPercent(150) !== 150).toBe(true);
  });

  it("边界 0 / 100 视为合法（非越界）→ 原样返回", () => {
    expect(clampPercent(0)).toBe(0);
    expect(clampPercent(100)).toBe(100);
  });
});

describe("notchInBand — 拖拽跨档触觉的去重判据（SIGLA-641，拖拽去吸附后改带判定）", () => {
  it("恰好落在预设档上 → 返回该档", () => {
    for (const notch of PERCENT_NOTCHES) {
      expect(notchInBand(notch)).toBe(notch);
    }
  });

  it("阈值带内（≤6）→ 返回最近档", () => {
    expect(notchInBand(23)).toBe(25);
    expect(notchInBand(52)).toBe(50);
    expect(notchInBand(2)).toBe(0);
    expect(notchInBand(97)).toBe(100);
  });

  it("档间连续区（>6）→ null（离档，不给触觉）", () => {
    expect(notchInBand(7)).toBeNull();
    expect(notchInBand(13)).toBeNull();
    expect(notchInBand(60)).toBeNull();
  });

  // 🔴 「跨档触觉次数 == 跨过的档位数、不是帧数」那条 AC 的实测在 `PercentSlider.test.tsx`——
  // 走真手势回调 + 真 hook。这里不重放一份 hook 逻辑：手抄的副本只会自证自己，且必然与 hook 漂移。
});

describe("worklet 声明顺序（SIGLA-678）", () => {
  // 本文件上面所有断言都跑在 vite 转译下、不经 worklets babel 插件，故 UI 线程那两类闭包缺陷
  // 对它们完全隐形（成因与两条硬约束见 percentSliderMath.ts 的 clampPercent / snapToNotch 注释）。
  // 只能退到源序断言：`positionToPercent` 排到 `clampPercent` 前面就是必红屏。
  const readSource = () =>
    readFileSync(resolve(import.meta.dirname, "./percentSliderMath.ts"), "utf8");
  /** 注释里要写这两种坏形态本身，断言前先剥掉注释，否则自证失败。 */
  const codeOnly = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

  it("clampPercent 声明在引用它的 positionToPercent 之前", () => {
    const source = readSource();
    const clampDeclaration = source.indexOf("export function clampPercent");
    const positionDeclaration = source.indexOf("export function positionToPercent");
    expect(clampDeclaration).toBeGreaterThan(-1);
    expect(positionDeclaration).toBeGreaterThan(clampDeclaration);
  });

  it("PERCENT_NOTCHES 不被写成参数默认值（参数作用域读不到闭包）", () => {
    expect(codeOnly(readSource())).not.toMatch(/=\s*PERCENT_NOTCHES/);
  });
});
