import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  dragProgress,
  DRAWER_SPRING,
  DRAWER_VELOCITY_THRESHOLD,
  grabProgress,
  releaseTarget,
} from "./drawerPhysics";

const W = 330; // 402 宽机型：402 − 72

describe("releaseTarget — 松手判定", () => {
  it("速度阈值两侧：刚过 500 按方向，刚好 500 及以下看位置", () => {
    expect(releaseTarget(0.1, 501)).toBe(1);
    expect(releaseTarget(0.9, -501)).toBe(0);
    expect(releaseTarget(0.1, 500)).toBe(0);
    expect(releaseTarget(0.9, -500)).toBe(1);
    expect(DRAWER_VELOCITY_THRESHOLD).toBe(500);
  });

  it("速度压过位置：过半时快速左甩照样关，不过半时快速右甩照样开", () => {
    expect(releaseTarget(0.95, -800)).toBe(0);
    expect(releaseTarget(0.05, 800)).toBe(1);
  });

  it("过半两侧：0.5 本身算不过半", () => {
    expect(releaseTarget(0.51, 0)).toBe(1);
    expect(releaseTarget(0.5, 0)).toBe(0);
    expect(releaseTarget(0.49, 0)).toBe(0);
  });

  it("橡皮筋段松手回全开", () => {
    expect(releaseTarget(1.05, 0)).toBe(1);
  });
});

describe("dragProgress — 跟手进度", () => {
  it("0..1 段线性跟手", () => {
    expect(dragProgress(0, W / 2, W)).toBeCloseTo(0.5);
    expect(dragProgress(1, -W / 4, W)).toBeCloseTo(0.75);
  });

  it("不低于 0：从关闭态往左拖钉在 0", () => {
    expect(dragProgress(0, -100, W)).toBe(0);
    expect(dragProgress(0.3, -W, W)).toBe(0);
  });

  it("阻尼段：超过 1 的部分按 0.2 衰减", () => {
    // raw = 1.25 ⇒ 1 + 0.25 × 0.2 = 1.05；raw = 1.1 ⇒ 1.02
    expect(dragProgress(1, W * 0.25, W)).toBeCloseTo(1.05);
    expect(dragProgress(0.9, W * 0.2, W)).toBeCloseTo(1.02);
  });

  it("上限 1.08：再怎么拉也不超过", () => {
    expect(dragProgress(1, W * 0.4, W)).toBeCloseTo(1.08);
    expect(dragProgress(1, W * 10, W)).toBe(1.08);
  });
});

describe("grabProgress — 中途起手", () => {
  it("动画中途被接住：从当前位置接手", () => {
    expect(grabProgress(0.37)).toBe(0.37);
    // 接手后继续跟手：0.37 + 拖动量
    expect(dragProgress(grabProgress(0.37), W * 0.1, W)).toBeCloseTo(0.47);
  });

  it("橡皮筋段被接住：按 1 起算，免得衰减被二次放大", () => {
    expect(grabProgress(1.06)).toBe(1);
  });
});

describe("DRAWER_SPRING — 临界阻尼不过冲", () => {
  it("damping = 2√(k·m) 且 overshootClamping", () => {
    expect(DRAWER_SPRING.damping).toBeCloseTo(
      2 * Math.sqrt(DRAWER_SPRING.stiffness * DRAWER_SPRING.mass),
    );
    expect(DRAWER_SPRING.stiffness).toBe(400);
    expect(DRAWER_SPRING.overshootClamping).toBe(true);
  });
});

describe("worklet 源码形态（SIGLA-678）", () => {
  // vitest 不跑 worklets babel 插件：声明顺序与参数默认值两类缺陷只在 UI 线程红屏，这里只能断言源码形态。
  const source = readFileSync(resolve(import.meta.dirname, "./drawerPhysics.ts"), "utf8");
  const codeOnly = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

  it("三个导出函数都是 worklet", () => {
    for (const name of ["grabProgress", "dragProgress", "releaseTarget"]) {
      expect(codeOnly).toMatch(
        new RegExp(`export function ${name}\\([^)]*\\)[^{]*\\{\\s*"worklet";`),
      );
    }
  });

  it("常量声明在引用它们的 worklet 之前", () => {
    const firstWorklet = codeOnly.indexOf("export function");
    for (const name of ["DRAWER_RUBBER", "DRAWER_RUBBER_MAX", "DRAWER_VELOCITY_THRESHOLD"]) {
      const decl = codeOnly.indexOf(`export const ${name} `);
      expect(decl).toBeGreaterThan(-1);
      expect(decl).toBeLessThan(firstWorklet);
    }
  });

  it("参数默认值不读模块常量", () => {
    expect(codeOnly).not.toMatch(/=\s*DRAWER_[A-Z_]+\s*[,)]/);
  });
});
