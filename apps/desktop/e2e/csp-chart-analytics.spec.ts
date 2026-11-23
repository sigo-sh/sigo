import { expect, test, waitForChartReady } from "./fixtures";

/**
 * 场景：图表就绪后 TradingView 的统计采样不触发 CSP。vendor 按 `Math.random() <= 0.02` 注入
 * `//www.google-analytics.com/analytics.js`（`app://` 下解析成 `app://www.google-analytics.com/…`）；
 * widgets 已关掉该 featureset。TradingView 升级后 featureset 键若变了，本用例转红。
 * 前置：同 startup.spec.ts；只在子 frame（图表 iframe）钉 `Math.random = () => 0`，主窗口的随机数不受影响。
 * 动作：启动到交易页，等图表就绪（采样与隐藏 loading indicator 在同一同步块，就绪即已跑过采样分支）。
 * 断言：teardown 判 CSP 零违规（2% 的随机违规由此变成确定性断言）。
 * 安全/清理：真 HL testnet 只读；进程与 userData 由 fixture 回收。
 */
test("图表就绪后的 TradingView 统计采样不触发 CSP", async ({ launchDesktop }) => {
  const { mainWindow } = await launchDesktop({
    initScript: () => {
      if (window.top !== window) Math.random = () => 0;
    },
  });
  await expect(mainWindow.getByTestId("create-order-panel")).toBeVisible();
  await waitForChartReady(mainWindow);
});
