import type { Page } from "@playwright/test";

const HYPER_UNIT_OPERATIONS = /api\.hyperunit(?:-testnet)?\.xyz\/operations\//;

/** 确定性基线：无 Unit operation / 无可发布报价；需要 Unit 能力的场景显式覆盖。 */
export async function installHyperUnitMock(page: Page): Promise<void> {
  await page.route(/api\.hyperunit(?:-testnet)?\.xyz\/v2\/estimate-fees$/, (route) =>
    route.fulfill({ json: {} }),
  );
  await page.route(HYPER_UNIT_OPERATIONS, async (route) => {
    await route.fulfill({ json: { operations: [] } });
  });
}
