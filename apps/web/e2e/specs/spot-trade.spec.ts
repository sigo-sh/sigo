import { expect, test } from "../fixtures/test";

test.use({
  hlMock: {
    ws: {
      activeAssetCtx: {
        channel: "activeSpotAssetCtx",
        data: {
          coin: "PURR/USDC",
          ctx: {
            coin: "PURR/USDC",
            prevDayPx: "4.6252",
            dayNtlVlm: "2104.2832",
            markPx: "4.5795",
            midPx: "4.60235",
            circulatingSupply: "198730257.8314400017",
          },
        },
      },
    },
  },
});

/**
 * 场景：PURR/USDC Spot 交易面装配 smoke。
 * 前置：确定性 fixture 提供 spot universe index 0 与行情数据。
 * 动作：打开 `/trade/PURR/USDC`。
 * 断言：SpotOrderForm 可见，且行情头按 Spot 口径展示金额、涨跌与 Contract 操作。
 * 安全/清理：全程使用密闭网 mock，无真实写入，无需清理。
 */
test("Spot 交易面装配渲染出下单表单", { tag: "@smoke" }, async ({ page }) => {
  await page.goto("/en-US/trade/PURR/USDC");

  // spot 专属下单表单在场（证 spot 槽位装配 + SpotOrderForm 渲染，与 perps surface 不同路径）
  await expect(page.getByTestId("spot-order-form")).toBeVisible();
  await expect(page.getByTestId("spot-order-footer")).toBeVisible();
  await expect(page.getByTestId("spot-order-value")).toBeVisible();
  await expect(page.getByTestId("spot-order-slippage")).toBeVisible();
  await expect(page.getByTestId("spot-order-fees")).toBeVisible();
  await expect(page.getByTestId("spot-market-24h-volume-value")).toHaveText("2,104.28 USDC");
  await expect(page.getByTestId("spot-market-cap-value")).toHaveText("910,085,216 USDC");
  await expect(page.getByTestId("spot-market-24h-change-value")).toHaveText("-0.0457 / -0.99%");
  const contractLink = page.getByTestId("spot-market-contract").getByRole("link");
  await expect(contractLink).toHaveText("0xc4bf...96c2");
  await expect(contractLink).toHaveAttribute(
    "href",
    "https://app.hyperliquid-testnet.xyz/explorer/token/0xc4bf3f870c0e9465323c0b6ed28096c2",
  );
  // 右栏下半区接入统一账户摘要，避免 Spot 桌面布局在下单表单后留空。
  await expect(page.getByTestId("trade-account-panel")).toBeVisible();
  await expect(page.getByTestId("trade-account-deposit")).toBeVisible();
  await expect(page.getByTestId("trade-account-withdraw")).toBeVisible();
  // 页面非白屏：有实际内容
  expect(await page.evaluate(() => document.body.innerText.length)).toBeGreaterThan(200);
});
