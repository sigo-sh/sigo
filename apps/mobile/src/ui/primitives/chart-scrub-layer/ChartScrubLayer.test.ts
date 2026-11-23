import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

describe("scrub 路径零 runOnJS（SIGLA-682 收敛后的共享落点）", () => {
  // 读数要全程跟在 UI 线程上（ADR-0120 决策 2）：采样路径上但凡出现一次 `runOnJS`，每帧就要跳一次
  // JS 线程。行为断言跑在替身上、抓不到这条 ⇒ 退到源码断言（同 SIGLA-678 的源序守卫思路）。
  //
  // 这一份罩 `src/ui/` 的共享件。各屏残留的专用件里，`FundingScrubReadout` 由 funding 面自己的守卫罩
  // （`screens/trade/chart/funding/FundingRateChart.test.tsx` 扫本面目录）；`ScrubChip`（prediction 面）
  // **无守卫**——那一侧改动前就没有这道闸，SIGLA-682 未开新面，不在本票范围内。
  const codeOnly = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  // 文件名不写死：本层日后再加 scrub 件时自动进守卫，不会「新文件静默不设防」。
  const scrubFiles = readdirSync(import.meta.dirname).filter(
    (file) => /Scrub/i.test(file) && !file.includes(".test."),
  );

  it("守卫覆盖 src/ui 的全部 scrub 源文件", () => {
    expect(scrubFiles).toContain("ChartScrubLayer.tsx");
    expect(scrubFiles).toContain("useChartScrubGesture.ts");
    expect(scrubFiles).toContain("chartScrubMath.ts");
  });

  it.each(scrubFiles)("%s 不含 runOnJS", (file) => {
    const source = readFileSync(resolve(import.meta.dirname, `./${file}`), "utf8");
    expect(codeOnly(source)).not.toMatch(/runOnJS/);
  });
});
