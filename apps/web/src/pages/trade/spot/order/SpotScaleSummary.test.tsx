// @vitest-environment jsdom
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { SpotMarket } from "@sigla/spot/testing";

import { cleanup, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { SpotScaleSummary } from "./SpotScaleSummary";

const market = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 10000,
  wsCoin: "PURR/USDC",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: true,
  isStrict: true,
});

afterEach(() => cleanup());

// SIGLA-1093：阶梯总额是 px×sz 派生的只读预估、从不进 wire ⇒ 镜像门 HALF_UP，与 spot footer 同口径
// （官方 testnet PURR/USDC 14.995 实测印 15.00）。
describe("SpotScaleSummary Order Value", () => {
  it.each([
    ["14.995", "15.00 USDC"],
    ["14.994", "14.99 USDC"],
  ])("%s 四舍五入到 2dp", (exact, shown) => {
    render(
      <SpotScaleSummary
        feeRates={undefined}
        market={market}
        ladder={null}
        orderValue={{ kind: "value", value: new BigNumber(exact) }}
      />,
    );

    expect(screen.getByTestId("spot-scale-order-value").textContent).toBe(shown);
  });
});
