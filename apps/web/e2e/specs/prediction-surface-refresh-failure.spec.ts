import { expect, test } from "../fixtures/prediction";

/**
 * 场景：registry、crypto、weather 浏览面已有卡片后，后台轮询连续失败。
 * 前置：三个 surface 的 events 首次请求成功，后续请求返回 502。
 * 动作：逐面打开并快进其既有 polling cadence，等待首次刷新与 retry 都失败。
 * 断言：失败响应确已发生，且每一面的原卡片数量与可见性保持不变。
 * 安全/清理：确定性只读 BFF mock；无写请求、无外部网络、无需清理。
 */
const SURFACES = [
  { path: "politics", pollMs: 60_000 },
  { path: "crypto", pollMs: 45_000 },
  { path: "weather", pollMs: 60_000 },
] as const;

test.use({ predictionMock: { failSurfaceRefreshes: SURFACES.map(({ path }) => path) } });

test("后台刷新失败时三个 browse renderer 都保留已有卡片", async ({ page }) => {
  await page.clock.install();

  for (const { path, pollMs } of SURFACES) {
    let failedRefreshCount = 0;
    page.on("response", (response) => {
      if (
        response.url().includes(`/api/prediction/v1/${path}/events`) &&
        response.status() === 502
      ) {
        failedRefreshCount += 1;
      }
    });
    await page.goto(`/en-US/prediction/${path}`);

    const cards = page.getByTestId("prediction-card");
    await expect(cards.first()).toBeVisible();
    const initialCardCount = await cards.count();

    await page.clock.fastForward(pollMs + 1_000);
    await expect.poll(() => failedRefreshCount).toBe(2);

    await expect(cards).toHaveCount(initialCardCount);
    await expect(cards.first()).toBeVisible();
  }
});
