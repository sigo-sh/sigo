// @vitest-environment jsdom
/**
 * 行骨架（票 11）。三条闸：**恒 6 条**、**三档表头印真字而组头不造假名**、
 * 🔴 **testid 不与真行/真组头重合**（否则确定性层 e2e 的 `waitFor(行出现)` 会被骨架骗过 = 假绿）。
 */
import type { ReactElement } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { GameRowSkeleton } from "./GameRowSkeleton";

function renderSkeleton(node: ReactElement) {
  i18n.load("en", {});
  i18n.activate("en");
  return render(<I18nProvider i18n={i18n}>{node}</I18nProvider>);
}

afterEach(cleanup);

describe("GameRowSkeleton — 行式面的首次加载态", () => {
  it("恒 6 条骨架行", () => {
    renderSkeleton(<GameRowSkeleton />);

    expect(screen.getAllByTestId("game-row-skeleton-row")).toHaveLength(6);
  });

  it("三档表头**印真字**（跨项目恒定的 chrome），组头**不造假名 / 不印件数**", () => {
    renderSkeleton(<GameRowSkeleton />);

    const text = (screen.getByTestId("game-row-skeleton").textContent ?? "").trim();

    // 组头标题是数据派生的（联赛名 / 日期）⇒ 骨架里只该有灰条：整块**除三档表头外零文字**
    // （断言整串而不是逐条 `toContain`——后者对「多印了个假组名 / 假件数」是瞎的）
    expect(text).toBe("MoneylineSpreadTotal");
  });

  it("🔴 **不复用行卡 / 组头的 testid**（复用了就会把 e2e 的「等行出现」骗过去）", () => {
    renderSkeleton(<GameRowSkeleton />);

    expect(screen.queryAllByTestId("game-row-card")).toHaveLength(0);
    expect(screen.queryAllByTestId("game-row-section")).toHaveLength(0);
    expect(screen.queryAllByTestId("prediction-card")).toHaveLength(0);
  });
});
