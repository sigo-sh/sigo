import { expect, test } from "../fixtures/prediction";

/**
 * 场景：registry、crypto、weather 浏览面的首次 events 请求失败且没有可用数据。
 * 前置：三个 surface 的 BFF 均持续返回 502。
 * 动作：逐面打开对应 browse 路由。
 * 断言：每一面显示原有 surface-specific 错误态，侧栏仍然可见。
 * 安全/清理：确定性只读 BFF mock；无写请求、无外部网络、无需清理。
 */
const SURFACES = ["politics", "crypto", "weather"] as const;

test.use({ predictionMock: { failSurfaces: SURFACES } });

test("首次取数失败时三个 browse renderer 都显示错误态", async ({ page }) => {
  for (const path of SURFACES) {
    await page.goto(`/en-US/prediction/${path}`);

    await expect(page.getByText(/Couldn’t load .*markets\. Please try again\./)).toBeVisible();
    await expect(page.getByTestId(`${path}-facet-sidebar`)).toBeVisible();
  }
});
