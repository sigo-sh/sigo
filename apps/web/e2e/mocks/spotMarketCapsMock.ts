import type { Page } from "@playwright/test";

/**
 * 自家 BFF `GET /api/market/v1/spot-market-caps`（SIGLA-429）——现货 Market Cap 的 CoinGecko 覆盖表。
 *
 * 打开市场选择器就会发这一发（跨源打 `apps/server`），不 mock 就会撞上密闭网 ⇒ 每个开过选择器的
 * spec 都在 teardown 炸「出逃」。
 *
 * **默认返回空表**：覆盖表为空 = 全表回落链上自算值 = 确定性层今天的口径，既有列断言逐字不变。
 * 要验覆盖优先级的 spec 自行在 case 内 `page.route` 覆盖这一条（后注册者先匹配）。
 */
export async function installSpotMarketCapsMock(page: Page): Promise<void> {
  await page.route(/\/api\/market\/spot-market-caps/, async (route) => {
    await route.fulfill({ json: { marketCaps: {} } });
  });
}
