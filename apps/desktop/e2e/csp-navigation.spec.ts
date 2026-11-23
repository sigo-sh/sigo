import { expect, test, waitForChartReady } from "./fixtures";

/**
 * 场景：主区导航全程不触发 enforce CSP 的违规（ADR-0210 §4）。
 * 前置：同 startup.spec.ts。
 * 动作：交易页 → 资产 → Earn → 回到交易页，逐页等锚点。
 * 断言：各页 URL / 锚点到位；teardown 判 CSP 零违规（各页懒加载的 chunk / 请求都在 enforce 下跑过）。
 * 安全/清理：真 HL testnet 只读；进程与 userData 由 fixture 回收。
 */
test("主区导航全程 CSP 零违规", async ({ launchDesktop }) => {
  const { mainWindow } = await launchDesktop();
  await expect(mainWindow.getByTestId("create-order-panel")).toBeVisible();

  await mainWindow.getByTestId("nav-portfolio").click();
  await expect(mainWindow).toHaveURL(/\/portfolio$/);

  await mainWindow.getByTestId("nav-earn").click();
  await expect(mainWindow).toHaveURL(/\/earn$/);

  await mainWindow.getByTestId("nav-trade").click();
  await expect(mainWindow.getByTestId("create-order-panel")).toBeVisible();
  await waitForChartReady(mainWindow);
});
