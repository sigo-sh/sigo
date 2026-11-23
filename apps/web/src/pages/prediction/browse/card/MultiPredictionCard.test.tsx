// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { predictionRuntimeSlot, type MultiPredictionCardView } from "@sigla/prediction";
import { createTestPredictionRuntime } from "@sigla/prediction/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { HeadlineBanner } from "../HeadlineBanner";
import { MultiPredictionCard } from "./MultiPredictionCard";

function multiCard(): MultiPredictionCardView {
  return {
    kind: "multi",
    eventId: "ev-1",
    slug: "ballon-dor-2026",
    title: "Ballon d'Or Winner 2026",
    imageUrl: null,
    volume: new BigNumber(25_300_000),
    endDateIso: null,
    outcomes: [
      {
        marketId: "m-1",
        yesTokenId: "t-1",
        title: "Harry Kane",
        chance: new BigNumber(0.54),
        paletteIndex: 0,
      },
      {
        marketId: "m-2",
        yesTokenId: "t-2",
        title: "Lamine Yamal",
        chance: new BigNumber(0.21),
        paletteIndex: 1,
      },
    ],
  };
}

function renderWithI18n(node: React.ReactElement) {
  i18n.load("en", {});
  i18n.activate("en");
  return render(
    <RuntimeRegistryProvider
      create={() => [bindRuntime(predictionRuntimeSlot, createTestPredictionRuntime().runtime)]}
    >
      <I18nProvider i18n={i18n}>{node}</I18nProvider>
    </RuntimeRegistryProvider>,
  );
}

afterEach(cleanup);

/**
 * 🔴 **这两条必须成对读**：本票的产物不是「少了个数字」而是「档位分家」——网格卡回归稿的 mini
 * （`Yes`/`No` 无价），横幅仍是稿的默认档（带价）。只钉网格那半条，下一个人把价加回来时照样绿。
 */
describe("多候选行的价格档位", () => {
  it("网格卡：只出概率与 Yes/No，不出价（回归稿的 mini 档）", () => {
    renderWithI18n(<MultiPredictionCard card={multiCard()} />);

    // apps/web 不引 @testing-library/jest-dom（见 AccountPopover.test.tsx）⇒ 断言走原生 DOM。
    const text = screen.getByRole("article").textContent ?? "";
    expect(text).toContain("54%");
    expect(text).toContain("Yes");
    expect(text).toContain("No");
    // 那个价与同行的 `54%` 逐字相同（`priceToCents(chance)`）⇒ 携带的信息量为 0。
    expect(text).not.toContain("¢");
  });

  it("头条横幅：候选行仍带价（稿的默认档，与网格卡刻意不同）", () => {
    renderWithI18n(<HeadlineBanner card={multiCard()} chart={null} />);

    const text = screen.getByTestId("prediction-headline").textContent ?? "";
    expect(text).toContain("54%");
    expect(text).toContain("54¢");
    expect(text).toContain("46¢");
  });
});
