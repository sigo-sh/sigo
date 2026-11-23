import { DESKTOP_BRIDGE_KEY } from "@sigla/desktop-bridge";

import { appRoute, expect, test, waitForChartReady } from "./fixtures";

/**
 * 场景：全新安装首启，从 `app://sigla/` 加载交易页（ADR-0210 §3）。
 * 前置：web `build:desktop` 产物 + `out/main`；临时 userData（无上次路由）。
 * 动作：启动 App，等交易面板与图表就绪。
 * 断言：首启路由 `/<locale>/trade/ETH`；交易面板可见；渲染层拿得到 preload bridge、拿不到 Node（sandbox + contextIsolation）；teardown 判 CSP 零违规。
 * 安全/清理：真 HL testnet 只读，不登录不签名；进程与 userData 由 fixture 回收。
 */
test("首启从 app:// 加载交易页，preload 只暴露 bridge", async ({ launchDesktop }) => {
  const { mainWindow } = await launchDesktop();

  await expect(mainWindow).toHaveURL(appRoute("/trade/ETH"));
  await expect(mainWindow.getByTestId("create-order-panel")).toBeVisible();
  await waitForChartReady(mainWindow);
  expect(
    await mainWindow.evaluate(
      (bridgeKey) => ({
        bridge: typeof (globalThis as Record<string, unknown>)[bridgeKey],
        require: typeof (globalThis as { require?: unknown }).require,
        process: typeof (globalThis as { process?: unknown }).process,
      }),
      DESKTOP_BRIDGE_KEY,
    ),
  ).toEqual({ bridge: "object", require: "undefined", process: "undefined" });
});
