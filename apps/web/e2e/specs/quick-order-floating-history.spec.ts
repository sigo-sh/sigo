import { expect, test } from "../fixtures/test";
import {
  expectToolbarPointerHits,
  TRADE_SETTINGS_KEY,
  waitFloatingChartMounted,
} from "../quickOrderFloatingWindow";

/**
 * 场景：v0 持久化的 Floating Quick Order 视口坐标在升级后迁移（SIGLA-1039）。
 * 前置：1920×1170 桌面视口，localStorage 保存 v0 记录、旧视口坐标 `(16,148)`。
 * 动作：写入旧记录并 reload 交易页。
 * 断言：旧坐标丢弃、以 v1 持久化图表相对默认位置 `(60,46)`，顶栏 pointer hit 落到 iframe。
 * 安全/清理：仅写当前浏览器 context 的 localStorage，不发真实订单或外部写请求。
 */
test("v0 视口坐标升级后回落图表内默认位置且不截获图表顶栏 pointer hit", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1170 });
  await page.goto("/en-US/trade/ETH");
  await waitFloatingChartMounted(page);

  await page.evaluate((key) => {
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      state?: Record<string, unknown>;
    };
    localStorage.setItem(
      key,
      JSON.stringify({
        ...stored,
        version: 0,
        state: {
          ...stored.state,
          quickOrderEnabled: true,
          quickOrderFloatingEnabled: true,
          quickOrderPlusEnabled: true,
          quickOrderFloatingPosition: { x: 16, y: 148 },
        },
      }),
    );
  }, TRADE_SETTINGS_KEY);
  await page.reload();

  const iframe = await waitFloatingChartMounted(page);
  await expectToolbarPointerHits(page, iframe);
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as {
          version?: number;
          state?: { quickOrderFloatingPosition?: { x: number; y: number } };
        };
        return { version: stored.version, position: stored.state?.quickOrderFloatingPosition };
      }, TRADE_SETTINGS_KEY),
    )
    .toEqual({ version: 1, position: { x: 60, y: 46 } });
});
