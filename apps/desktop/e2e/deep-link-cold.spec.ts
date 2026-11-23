import { appRoute, DEEP_LINK_SCHEME, expect, test, waitForChartReady } from "./fixtures";

/**
 * 场景：冷启动深链——链接在 argv 里（Windows 冷启动形态），拼进首次加载 URL（ADR-0210 §6）。
 * macOS 冷启动走 ready 之前的 `open-url`，Playwright 拿到进程时已过 ready，测不到；归 SIGLA-1760 安装包 QA。
 * 前置：同 startup.spec.ts。
 * 动作：带 `sigla-testnet://trade/BTC` 启动。
 * 断言：首次加载即 `/<locale>/trade/BTC`，交易面板可见；teardown 判 CSP 零违规。
 * 安全/清理：真 HL testnet 只读；进程与 userData 由 fixture 回收。
 */
test("冷启动深链：argv 里的链接拼进首次加载", async ({ launchDesktop }) => {
  const { mainWindow } = await launchDesktop({ args: [`${DEEP_LINK_SCHEME}://trade/BTC`] });

  await expect(mainWindow).toHaveURL(appRoute("/trade/BTC"));
  await expect(mainWindow.getByTestId("create-order-panel")).toBeVisible();
  await waitForChartReady(mainWindow);
});
