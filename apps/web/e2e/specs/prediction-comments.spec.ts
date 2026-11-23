import { expect, test } from "../fixtures/prediction";

/**
 * Discussion / Comments 的**唯一一条 e2e**（票 14 T9 / PRD 测试选层）：**空流 vs 502 两态可辨**。
 *
 * 🔴 只留这一条是有判据的：评论面其余全部行为（四态排版、判别式四档、徽章 top 1、回复缩进、
 * 到底态不留按钮、Retry 触发 refetch）在组件层判得动，**且判得更准**——ADR-0051 上行刃的反面。
 * 上到浏览器只为守一件组件层守不住的事：**端点真的 502 时，这一整条链（BFF → hook → 面）
 * 落到的是失败态而不是空态**。这条一旦反了，故障会被渲成一个「大家还没开始聊」的正常空页。
 */
const BINARY_URL = "/en-US/prediction/markets/will-btc-hit-100k";

test("空流 → `No comments yet.`，且没有 Retry（空不是错）", async ({ page }) => {
  await page.goto(BINARY_URL);

  await expect(page.getByTestId("prediction-comments-empty")).toHaveText("No comments yet.");
  await expect(page.getByTestId("prediction-comments-error")).toHaveCount(0);
});

test.describe("上游 502", () => {
  test.use({ predictionMock: { failComments: true } });

  test("🔴 失败态与空态**长得不一样**：出 `Couldn't load comments.` + 真 Retry", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.goto(BINARY_URL);

    const failure = page.getByTestId("prediction-comments-error");
    // 失败态在 React Query 默认 3 次重试（1s/2s/4s 退避）耗尽后才出，单次 10s 断言预算不够。
    await expect(failure).toContainText("Couldn't load comments.", { timeout: 30_000 });
    await expect(failure.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.getByTestId("prediction-comments-empty")).toHaveCount(0);
  });
});
