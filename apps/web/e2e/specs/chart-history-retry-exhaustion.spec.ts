import { expect, test } from "../fixtures/test";
import type { InfoRequest } from "../mocks/fixtureRegistry";

/**
 * 场景：SIGLA-1210，持续网络失败不能被吞成成功无数据。
 * 前置：真实 v27 vendor、密闭 HL mock；仅 ETH 图表有 endTime 的历史窗口持续 abort。
 * 动作：初挂图表并等待有界退避耗尽。
 * 断言：同一窗口总共四次请求后停止，主图与 Volume 保留红色错误角标。
 * 安全/清理：无真实 HL 请求或金融写入；fixture teardown 撤回 mock 和页面会话。
 */
test("历史窗口重试耗尽后保留主图和成交量错误角标", async ({ page }) => {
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
    attempts.set(key, (attempts.get(key) ?? 0) + 1);
    await route.abort("failed");
  });

  await page.goto("/en-US/trade/ETH");
  const frame = page.frameLocator('[data-testid="trading-view-chart"] iframe');
  // vendor iframe 冷加载 + 三次退避（1s / 2s / 4s）才落错误角标。
  await expect(frame.locator('[class*="dataProblem"]')).toHaveCount(2, { timeout: 30_000 });
  expect(new Set(attempts.values())).toEqual(new Set([4]));
});
