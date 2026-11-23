import { expect, test } from "../../fixtures/testnetWrite";
import { expectSuccessToast } from "../../helpers";
import {
  beginSubmissionTracking,
  cleanupBtcPosition,
  closeExactPosition,
  confirmPendingSubmission,
  connectAndEnableTrading,
  filledOid,
  orderCloids,
  readMarkPrice,
  sizeForNotional,
  submissionAttempt,
} from "./testnetOrderHelpers";

/**
 * 场景：Floating Quick Order 走统一确认与真实签名路径开仓。
 * 前置：专用钱包没有 BTC 仓位；Quick Order 默认启用。
 * 动作：填写小额数量，点击 Market Buy 并确认，然后按 BTC 持仓行精确全平。
 * 断言：Quick Order 回执 filled、输入清空、BTC 持仓出现后消失。
 * 安全/清理：finally 只关闭本场景创建的 BTC 仓位；禁止 Close All。
 */
test("testnet 写路径：Quick Order 市价开仓后精确平仓", async ({ page }) => {
  test.setTimeout(240_000);
  let positionCreated = false;
  const attempt = submissionAttempt();

  await page.goto("/en-US/trade/BTC");
  await connectAndEnableTrading(page);
  await beginSubmissionTracking(attempt);
  await page.getByTestId("tab-positions").click();
  const position = page.locator('tr[data-position-coin="BTC"]');
  await expect(position, "TESTNET_WRITE_PRECONDITION: 专用钱包运行前不得已有 BTC 仓位").toHaveCount(
    0,
  );

  const mark = await readMarkPrice(page);
  const amount = page.getByRole("textbox", { name: "Quick Order amount" });
  await expect(amount, "TESTNET_WRITE_PRECONDITION: Floating Quick Order 必须启用").toBeVisible();

  try {
    await amount.fill(sizeForNotional(mark));
    await page.getByRole("button", { name: /Market Buy/ }).click();
    const { payload, response } = await confirmPendingSubmission(page, "order", attempt);
    expect(orderCloids(response.request()), "Quick Order 应生成唯一 cloid").toHaveLength(1);
    expect(
      filledOid(payload),
      `TESTNET_WRITE_RESULT: Quick Order 未 filled：${JSON.stringify(payload)}`,
    ).toBeDefined();
    positionCreated = true;
    await expectSuccessToast(page, 30_000);
    await expect(amount).toHaveValue("");
    await page.getByTestId("tab-positions").click();
    await expect(position).toBeVisible({ timeout: 60_000 });
    await closeExactPosition(page, "BTC");
    positionCreated = false;
    attempt.placementSent = false;
  } finally {
    if (positionCreated || attempt.placementSent) await cleanupBtcPosition();
  }
});
