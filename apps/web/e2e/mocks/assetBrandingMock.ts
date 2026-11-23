import type { Page } from "@playwright/test";

const ASSET_LOGO_MANIFEST = "https://assets.sigla.pro/market-icons/v1/manifest.json";

/** 确定性层不访问生产 R2；默认返回合法空清单，让 UI 走生成头像 fallback。 */
export async function installAssetBrandingMock(page: Page): Promise<void> {
  // TradingView vendor 随机拉取的遥测脚本仅在封闭夹具里返回空脚本，不访问外部站点。
  await page.route(/^https?:\/\/www\.google-analytics\.com\/analytics\.js$/, async (route) => {
    await route.fulfill({ contentType: "application/javascript", body: "" });
  });
  await page.route(ASSET_LOGO_MANIFEST, async (route) => {
    await route.fulfill({
      json: {
        schemaVersion: 1,
        generatedAt: "2026-08-09T00:00:00.000Z",
        assets: {},
        identities: {},
      },
    });
  });
}
