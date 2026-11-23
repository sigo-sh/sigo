import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

/**
 * SIGLA-1028：紧凑布局下单区的 Max 滑点入口（SIGLA-1033 起改为就地弹窗）。
 *
 * 场景：740px perp 用户在 Market 下单时点 Max 滑点。
 * 前置：确定性 fixture 已进入 TradingReady。
 * 动作：底部 Buy / Long 拉起下单 sheet → Market → 填 size → 点 Max 滑点。
 * 断言：在下单 sheet 之上弹出 Adjust Max Slippage（滑点输入框可见）。
 * 安全/清理：不提交订单。
 */
test("740px perp：Market tab 点 Max 滑点就地弹 Adjust Max Slippage", async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 900 });
  await page.goto("/en-US/trade/BTC");

  // compact perp 下单区收在底部 Buy / Long 拉起的 sheet 里。
  await page.getByTestId("mobile-open-buy").click();
  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.market).click();
  await page.getByTestId("size-input").fill("0.001");
  await page.getByTestId("max-slippage").click();

  await expect(page.getByTestId("max-slippage-dialog-input")).toBeVisible();
});
