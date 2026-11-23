// @vitest-environment jsdom
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SpotMarket } from "@sigla/spot/testing";
import { maxSlippageBpsSnapshot, setMaxSlippageBps } from "@sigla/trade-settings";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { SpotOrderFooter } from "./SpotOrderFooter";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: false,
  isStrict: false,
});

type FooterProps = Parameters<typeof SpotOrderFooter>[0];

function renderFooter(
  slippage: FooterProps["slippage"],
  orderValue: FooterProps["orderValue"] = { kind: "unknown" },
): void {
  render(
    <SpotOrderFooter
      feeRates={{ takerRate: "0.0007", makerRate: "0.0004" }}
      market={market}
      orderType="market"
      orderValue={orderValue}
      slippage={slippage}
    />,
  );
}

beforeEach(() => setMaxSlippageBps(800));
afterEach(() => {
  cleanup();
  setMaxSlippageBps(800);
});

// SIGLA-1093：Order Value 是 px×sz 派生的只读预估、从不进 wire ⇒ 镜像门 HALF_UP。
// 官方 testnet PURR/USDC 0.14995 × 100 = 14.995 实测印 15.00（FLOOR 会印 14.99）。
describe("SpotOrderFooter Order Value — SIGLA-1093", () => {
  it.each([
    ["14.995", "15.00 USDC"],
    ["14.994", "14.99 USDC"],
  ])("%s 四舍五入到 2dp", (exact, shown) => {
    renderFooter({ kind: "unknown" }, { kind: "value", value: new BigNumber(exact) });

    expect(screen.getByText("Order Value").parentElement?.textContent).toContain(shown);
  });
});

describe("SpotOrderFooter 滑点行 — SIGLA-1033", () => {
  it("空 size Est 为 --，Max 印设置值", () => {
    renderFooter({ kind: "unknown" });

    expect(screen.getByTestId("spot-order-slippage").textContent).toBe("Est: -- / Max: 8.00%");
  });

  it("有估算时印四位小数百分比", () => {
    renderFooter({ kind: "value", value: new BigNumber("0.001") });

    expect(screen.getByTestId("spot-order-slippage").textContent).toBe("Est: 0.1000% / Max: 8.00%");
  });

  it("点 Max 就地弹 Adjust Max Slippage，Confirm 写 store 并刷新页脚；取消不写", () => {
    renderFooter({ kind: "unknown" });

    fireEvent.click(screen.getByTestId("spot-max-slippage"));
    expect(screen.getByRole("dialog", { name: "Adjust Max Slippage" })).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Max slippage" }), {
      target: { value: "3" },
    });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Max slippage" }), { key: "Escape" });
    expect(maxSlippageBpsSnapshot()).toBe(800);

    fireEvent.click(screen.getByTestId("spot-max-slippage"));
    fireEvent.change(screen.getByRole("textbox", { name: "Max slippage" }), {
      target: { value: "3" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(maxSlippageBpsSnapshot()).toBe(300);
    expect(screen.getByTestId("spot-max-slippage").textContent).toBe("3.00%");
  });
});
