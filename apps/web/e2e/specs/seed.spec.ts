import { expect, test } from "../fixtures/test";

/**
 * 写 spec 种子（ADR-0050 / ADR-0054）。主循环手写新测试时**克隆此文件**起手 → 天然继承确定性
 * fixture：HL 网络 mock（hlMock）+ DEV_AUTO_AUTH 登录。场景化数据经 `test.use({ hlMock: {...} })`。
 * 定位优先 getByTestId / getByRole，写前用 `verify` skill 在跑起来的 app 上现验存在；断言用 expect。
 */
test.describe("Test group", () => {
  test("seed", async ({ page }) => {
    await page.goto("/en-US/trade/BTC");
    await expect(page.getByTestId("create-order-panel")).toBeVisible();
  });
});
