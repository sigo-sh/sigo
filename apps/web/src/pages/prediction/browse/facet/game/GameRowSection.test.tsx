// @vitest-environment jsdom
/**
 * 组头（PRD F3 / L5）。**印件数不印成交量**、走 ICU plural（`n=1` 出 `1 game` 不是 `1 games`），
 * 缺标题时只剩件数（不回落裸 slug / 假日期）。
 */
import type { ReactElement } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { GameRowSection } from "./GameRowSection";

function renderSection(node: ReactElement) {
  i18n.load("en", {});
  i18n.activate("en");
  return render(<I18nProvider i18n={i18n}>{node}</I18nProvider>);
}

afterEach(cleanup);

describe("GameRowSection — 组头", () => {
  it("🔴 `n=1` 出单数 `1 game`（ICU plural，不是拼 `1 games`）", () => {
    renderSection(
      <GameRowSection title="MLB" count={1}>
        <div>row</div>
      </GameRowSection>,
    );

    const header = screen.getByTestId("game-row-section").textContent ?? "";
    expect(header).toContain("1 game");
    expect(header).not.toContain("1 games");
  });

  it("`n>1` 出复数，且组头**不印聚合成交量**", () => {
    renderSection(
      <GameRowSection title="MLB" count={13}>
        <div>row</div>
      </GameRowSection>,
    );

    const header = screen.getByTestId("game-row-section").textContent ?? "";
    expect(header).toContain("13 games");
    expect(header).not.toContain("Vol");
    expect(header).not.toContain("$");
  });

  it("标题 + **三档**列名同排（三档表头每组重复一次）", () => {
    renderSection(
      <>
        <GameRowSection title="Fri, Aug 7" count={2}>
          <div>row</div>
        </GameRowSection>
        <GameRowSection title="Sat, Aug 8" count={1}>
          <div>row</div>
        </GameRowSection>
      </>,
    );

    const header = screen.getAllByTestId("game-row-section")[0]?.textContent ?? "";
    expect(header).toContain("Fri, Aug 7");
    expect(header).toContain("Moneyline");
    expect(header).toContain("Spread");
    expect(header).toContain("Total");
    // 两个组各印一份三档表头（滚到页面中部仍知道每列是什么）
    expect(screen.getAllByTestId("game-odds-header-moneyline")).toHaveLength(2);
    expect(screen.getAllByTestId("game-odds-header-spread")).toHaveLength(2);
    expect(screen.getAllByTestId("game-odds-header-total")).toHaveLength(2);
  });

  it("🔴 组级缺档 → 该列表头置灰，**列仍在**（⛔ 不做整列不渲）", () => {
    renderSection(
      <GameRowSection title="NFL" count={3} dimmedColumns={["spread", "total"]}>
        <div>row</div>
      </GameRowSection>,
    );

    expect(screen.getByTestId("game-odds-header-moneyline").dataset["dimmed"]).toBe("false");
    expect(screen.getByTestId("game-odds-header-spread").dataset["dimmed"]).toBe("true");
    expect(screen.getByTestId("game-odds-header-total").dataset["dimmed"]).toBe("true");
    // 置灰只改文字色：列名照印、节点照在
    expect(screen.getByTestId("game-odds-header-spread").textContent).toBe("Spread");
  });

  it("缺标题（字典无该档 / 无开赛日期）→ 只剩件数，不印占位串", () => {
    renderSection(
      <GameRowSection title={undefined} count={2}>
        <div data-testid="row" />
      </GameRowSection>,
    );

    const header = screen.getByTestId("game-row-section").textContent ?? "";
    expect(header).toContain("2 games");
    expect(header).not.toContain("undefined");
    // 行照常渲（缺标题不该把整组吞掉）
    expect(screen.getByTestId("row")).toBeDefined();
  });
});
