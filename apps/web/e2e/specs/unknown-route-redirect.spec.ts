import { expect, test } from "../fixtures/test";

/**
 * 场景：受支持 locale 下的未知 URL 统一回到默认交易页。
 * 前置：确定性 TradingReady 基线；未知片段为 SIGLA-315 测试专用，避免撞未来产品路由。
 * 动作：分别直达未知 URL，以及从已注册页通过浏览器 history 发起客户端导航。
 * 断言：最终 URL 为 locale-aware 默认交易页、交易面板可见、无裸 Not Found，且 replace 不留下未知 history entry。
 * 安全/清理：全动态网络 mock，无外部写入。
 */
test("未知路由 replace 到当前 locale 的默认交易页", async ({ page }) => {
  const unknownPath = "/zh-CN/triage-sigla-315-unknown-route-20260823";
  const defaultTradePath = "/zh-CN/trade/ETH";

  await page.goto(unknownPath);

  await expect(page).toHaveURL(defaultTradePath);
  await expect(page.getByTestId("create-order-panel")).toBeVisible();
  await expect(page.getByText("Not Found", { exact: true })).toHaveCount(0);

  await page.goto("/zh-CN/portfolio");
  await expect(page).toHaveURL(/\/zh-CN\/portfolio/);

  await page.evaluate((path) => {
    window.history.pushState({}, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, unknownPath);

  await expect(page).toHaveURL(defaultTradePath);
  await expect(page.getByTestId("create-order-panel")).toBeVisible();
  await expect(page.getByText("Not Found", { exact: true })).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL(/\/zh-CN\/portfolio/);
});

/**
 * 场景：兜底重定向连跳落 /trade/ETH 不进整页错误边界（SIGLA-1087）。
 * 前置：确定性 TradingReady 基线。
 * 动作：依次直开不支持的 locale / 未知路径 / 小写 coin / 无 locale 四类兜底样本。
 * 断言：每次都落到 ETH 交易页、下单卡可见，且无「Something went wrong」。
 * 安全/清理：全动态网络 mock，无外部写入。
 */
test("兜底重定向连跳落交易页不进错误边界", async ({ page }) => {
  for (const path of [
    "/xx-XX/trade/ETH",
    "/en-US/builderCodes",
    "/en-US/trade/eth",
    "/trade/ETH",
  ]) {
    await page.goto(path);

    await expect(page).toHaveURL(/\/trade\/ETH$/);
    await expect(page.getByTestId("create-order-panel")).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  }
});
