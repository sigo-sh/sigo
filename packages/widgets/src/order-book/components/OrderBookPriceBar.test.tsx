import type { ComponentProps } from "react";
// eslint-disable-next-line import-x/no-extraneous-dependencies -- test harness 初始化 @lingui/react 的 peer i18n 实例。
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { render, screen } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { numberFormatConfig, type NumberFormat } from "@sigla/shared-kernel";

import { OrderBookPriceBar } from "./OrderBookPriceBar";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function renderPriceBar(props: ComponentProps<typeof OrderBookPriceBar>) {
  return render(
    <I18nProvider i18n={i18n}>
      <OrderBookPriceBar {...props} />
    </I18nProvider>,
  );
}

describe("OrderBookPriceBar", () => {
  it("renders the available spread as three centered segments without parentheses", () => {
    renderPriceBar({
      formatOfficialPrice: (value) => value,
      spread: new BigNumber("6.745"),
      spreadPct: new BigNumber("23.562"),
    });

    expect(screen.getByTestId("price-bar-label").textContent).toBe("Spread");
    expect(screen.getByTestId("price-bar-value").textContent).toBe("6.745");
    expect(screen.getByTestId("price-bar-percentage").textContent).toBe("23.562%");
    expect(screen.queryByTestId("price-bar-last")).toBeNull();
    expect(screen.queryByTestId("price-bar-mid")).toBeNull();
    expect(screen.queryByTestId("price-bar-toggle")).toBeNull();
  });

  it("retains the unavailable fallback for a one-sided or empty book", () => {
    renderPriceBar({
      formatOfficialPrice: (value) => value,
      spread: null,
      spreadPct: null,
    });

    expect(screen.getByTestId("price-bar-spread").textContent).toBe("Spread —");
  });

  it("uses the unavailable fallback when the spread percentage cannot be calculated", () => {
    renderPriceBar({
      formatOfficialPrice: (value) => value,
      spread: new BigNumber("1"),
      spreadPct: null,
    });

    expect(screen.getByTestId("price-bar-spread").textContent).toBe("Spread —");
  });
});

describe("Spread 百分比偏好", () => {
  const originalFormat = numberFormatConfig.get();
  afterEach(() => numberFormatConfig.set(originalFormat));

  it.each<[NumberFormat, string, string, string]>([
    ["1,234.56", "-1,234.567%", "0.000%", "1.200%"],
    ["1.234,56", "-1.234,567%", "0,000%", "1,200%"],
    ["1234,56", "-1234,567%", "0,000%", "1,200%"],
    ["1 234,56", "-1\u00a0234,567%", "0,000%", "1,200%"],
  ])("%s 真实 Spread 组件保留三位、负号与尾零", (format, large, zero, padded) => {
    numberFormatConfig.set(format);
    const props = { formatOfficialPrice: (value: string) => value, spread: new BigNumber("1") };
    const view = renderPriceBar({ ...props, spreadPct: new BigNumber("-1234.567") });
    expect(screen.getByTestId("price-bar-percentage").textContent).toBe(large);
    const samples: ReadonlyArray<readonly [string, string]> = [
      ["0", zero],
      ["1.2", padded],
    ];
    for (const [amount, expected] of samples) {
      view.rerender(
        <I18nProvider i18n={i18n}>
          <OrderBookPriceBar {...props} spreadPct={new BigNumber(amount)} />
        </I18nProvider>,
      );
      expect(screen.getByTestId("price-bar-percentage").textContent).toBe(expected);
    }
  });
});
