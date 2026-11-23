import type { Page } from "@playwright/test";

/** 与默认空账户账本一致：桥接历史读口返回空数组，避免确定性层访问真实 indexer。 */
export async function installAcrossBridgeMock(page: Page): Promise<void> {
  await page.route(
    /^https:\/\/(?:dev\.)?indexer\.api\.across\.to\/hyperliquid-transfers(?:\?|$)/,
    async (route) => {
      await route.fulfill({ json: [] });
    },
  );
}
