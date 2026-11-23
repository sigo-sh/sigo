// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { ProbGauge } from "./ProbGauge";

function renderGauge(node: React.ReactElement) {
  i18n.load("en", {});
  i18n.activate("en");
  return render(<I18nProvider i18n={i18n}>{node}</I18nProvider>);
}

/** 进度弧那个节点的语义色类（几何不测——测自己内联的常量等于同义反复）。 */
function toneClassOf(): string {
  const svg = screen.getByTestId("prob-gauge-progress").closest("svg");
  return svg?.getAttribute("class") ?? "";
}

afterEach(cleanup);

/**
 * 默认三档（≥50 Yes 色 / ≥25 警示 / 其余 No 色）是稿 `ProbGauge` 的新口径——**旧实现只有涨跌二分**，
 * 25~50 那一段会印成红的。updown 卡刻意留在涨跌二分（`tone="updown"`），两条必须成对读：
 * 只钉三档、下一个人把 updown 也切成三档照样绿。
 *
 * 默认档是 Yes/No 二元结果的置信度（ADR-0139 §10 / SIGLA-804）：走恒定的 `text-outcome-yes`/
 * `text-outcome-no`，不随冷暖轴翻转；`updown` 是真实价格方向，仍走跟随冷暖轴的 `text-long`/`text-short`。
 */
describe("ProbGauge 语义色档位", () => {
  it("≥50% 走 Yes 结果色（恒定，不随冷暖轴翻转）", () => {
    renderGauge(<ProbGauge chance={new BigNumber(0.5)} />);
    expect(toneClassOf()).toContain("text-outcome-yes");
  });

  it("25%~50% 走警示色（新增的中间档）", () => {
    renderGauge(<ProbGauge chance={new BigNumber(0.25)} />);
    expect(toneClassOf()).toContain("text-warning");
  });

  it("<25% 走 No 结果色（恒定，不随冷暖轴翻转）", () => {
    renderGauge(<ProbGauge chance={new BigNumber(0.2499)} />);
    expect(toneClassOf()).toContain("text-outcome-no");
  });

  it("tone=updown 无中间档，走跟随冷暖轴的涨跌色：32% 是跌色", () => {
    renderGauge(<ProbGauge chance={new BigNumber(0.32)} tone="updown" />);
    expect(toneClassOf()).toContain("text-short");
  });

  it("tone=updown ≥50% 是涨色（跟随冷暖轴，与默认档 Yes 色分槽）", () => {
    renderGauge(<ProbGauge chance={new BigNumber(0.5)} tone="updown" />);
    expect(toneClassOf()).toContain("text-long");
  });
});

describe("ProbGauge 零值", () => {
  it("0% 不画进度弧（round linecap 会把它画成一个点，读起来像 1%）", () => {
    renderGauge(<ProbGauge chance={new BigNumber(0)} />);
    expect(screen.queryByTestId("prob-gauge-progress")).toBeNull();
  });

  it("数字与 `%` 分开渲染但连读仍是 `32%`", () => {
    const { container } = renderGauge(<ProbGauge chance={new BigNumber(0.32)} />);
    expect(container.textContent).toContain("32%");
  });
});
