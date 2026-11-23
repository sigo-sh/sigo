import type { IChartWidgetApi } from "@sigla/charting-library";

import { expect, test } from "../fixtures/test";
import type { InfoRequest } from "../mocks/fixtureRegistry";

/**
 * 场景：SIGLA-1210，历史 K 线前两次网络失败后自动恢复。
 * 前置：真实 v27 vendor、密闭 HL mock；24h High/Low 的无 endTime 请求不注入故障。
 * 动作：初挂 ETH 图表，同一历史窗口前两次 abort，第三次回放既有 K 线录制。
 * 断言：各历史窗口均请求三次，图表 dataReady、收盘读数非空，主图和 Volume 无红色错误角标。
 * 安全/清理：无真实 HL 请求或金融写入；fixture teardown 撤回 mock 和页面会话。
 */
test("历史窗口前两次网络失败后恢复 K 线和成交量", async ({ page }) => {
  const attempts = new Map<string, number>();
  await page.route(/hyperliquid(-testnet)?\.xyz\/info$/, async (route) => {
    const body = route.request().postDataJSON() as InfoRequest;
    if (
      body.type !== "candleSnapshot" ||
      body.req?.coin !== "ETH" ||
      body.req.endTime === undefined
    ) {
      await route.fallback();
      return;
    }
    const key = JSON.stringify(body.req);
    const attempt = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, attempt);
    if (attempt <= 2) await route.abort("failed");
    else await route.fallback();
  });

  await page.goto("/en-US/trade/ETH");
  const chart = page.getByTestId("trading-view-chart");
  await expect
    .poll(
      () =>
        chart.evaluate((el) => {
          const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
            (Window & { tradingViewApi?: { activeChart(): IChartWidgetApi } }) | null;
          return frame?.tradingViewApi?.activeChart().dataReady() ?? false;
        }),
      // vendor iframe 冷加载 + 两次退避（1s / 2s）；同目录其他图表 spec 给 30～60s。
      { timeout: 30_000 },
    )
    .toBe(true);
  const frame = page.frameLocator('[data-testid="trading-view-chart"] iframe');
  const close = frame
    .locator('[class*="valueTitle-"]')
    .filter({ hasText: /^C$/ })
    .first()
    .locator("..")
    .locator('[class*="valueValue-"]');
  await expect(close).toHaveText(/\d/);
  await expect(frame.locator('[class*="dataProblem"]')).toHaveCount(0);
  expect(new Set(attempts.values())).toEqual(new Set([3]));
});
