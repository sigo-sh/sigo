// eslint-disable-next-line import-x/no-extraneous-dependencies -- test harness 初始化 @lingui/react 的 peer i18n 实例。
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { render, screen, within } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { numberFormatConfig, type NumberFormat } from "@sigla/shared-kernel";

import { OrderBookTooltip } from "./OrderBookTooltip";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });
const props = {
  market: {
    baseCoin: "ETH",
    quoteCoin: "USDC",
    formatOfficialPrice: (value: string) => value,
    formatSize: (value: string) => value,
    formatOrderBookQuoteValue: (value: BigNumber) => value.toFixed(),
  },
  level: { px: "100", sz: "1", total: "1", totalQuote: "100" },
  rect: { top: 100, left: 300, right: 500 },
};

describe("Distance from Mid 百分比偏好", () => {
  const originalFormat = numberFormatConfig.get();
  afterEach(() => numberFormatConfig.set(originalFormat));

  it.each<[NumberFormat, string, string, string]>([
    ["1,234.56", "-1,234.5678%", "0.0000%", "1.2000%"],
    ["1.234,56", "-1.234,5678%", "0,0000%", "1,2000%"],
    ["1234,56", "-1234,5678%", "0,0000%", "1,2000%"],
    ["1 234,56", "-1\u00a0234,5678%", "0,0000%", "1,2000%"],
  ])("%s 真实浮层保留四位、负号与尾零", (format, large, zero, padded) => {
    numberFormatConfig.set(format);
    const view = render(
      <I18nProvider i18n={i18n}>
        <OrderBookTooltip {...props} distanceFromMid={new BigNumber("-1234.5678")} />
      </I18nProvider>,
    );
    expect(
      within(screen.getByRole("tooltip")).getByText(large, { normalizer: (text) => text })
        .textContent,
    ).toBe(large);
    const samples: ReadonlyArray<readonly [string, string]> = [
      ["0", zero],
      ["1.2", padded],
    ];
    for (const [amount, expected] of samples) {
      view.rerender(
        <I18nProvider i18n={i18n}>
          <OrderBookTooltip {...props} distanceFromMid={new BigNumber(amount)} />
        </I18nProvider>,
      );
      expect(
        within(screen.getByRole("tooltip")).getByText(expected, { normalizer: (text) => text })
          .textContent,
      ).toBe(expected);
    }
    view.rerender(
      <I18nProvider i18n={i18n}>
        <OrderBookTooltip {...props} distanceFromMid={null} />
      </I18nProvider>,
    );
    expect(within(screen.getByRole("tooltip")).getByText("—").textContent).toBe("—");
    view.rerender(
      <I18nProvider i18n={i18n}>
        <OrderBookTooltip {...props} />
      </I18nProvider>,
    );
    expect(within(screen.getByRole("tooltip")).queryByText("Distance from Mid")).toBeNull();
  });
});
