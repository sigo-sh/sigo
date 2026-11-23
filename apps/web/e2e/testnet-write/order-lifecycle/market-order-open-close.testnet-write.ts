import { PERPS_ORDER_TYPE_TEST_ID } from "../../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../../fixtures/testnetWrite";
import { expectSuccessToast } from "../../helpers";
import {
  beginSubmissionTracking,
  cleanupBtcPosition,
  closeExactPosition,
  connectAndEnableTrading,
  filledOid,
  readMarkPrice,
  sizeForNotional,
  submissionAttempt,
  submitConfirmed,
} from "./testnetOrderHelpers";

/**
 * 场景：主下单面板以小额 BTC 市价单开仓并精确全平。
 * 前置：专用钱包没有 BTC 仓位；testnet 行情与交易授权可用。
 * 动作：提交 Market Buy，等待持仓投影，再通过该 BTC 行提交 reduce-only Market Close。
 * 断言：开仓回执为 filled；BTC 持仓出现且平仓后消失。
 * 安全/清理：finally 只关闭本场景创建的 BTC 仓位；禁止 Close All。
 */
test("testnet 写路径：BTC 市价开仓后精确平仓", async ({ page }) => {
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
  try {
    await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.market).click();
    await page.getByTestId("size-input").fill(sizeForNotional(mark));
    const { payload } = await submitConfirmed(page, "buy", "order", attempt);
    expect(
      filledOid(payload),
      `TESTNET_WRITE_RESULT: 市价单未 filled：${JSON.stringify(payload)}`,
    ).toBeDefined();
    positionCreated = true;
    await expectSuccessToast(page, 30_000);
    await page.getByTestId("tab-positions").click();
    await expect(position).toBeVisible({ timeout: 60_000 });
    await closeExactPosition(page, "BTC");
    positionCreated = false;
    attempt.placementSent = false;
  } finally {
    if (positionCreated || attempt.placementSent) await cleanupBtcPosition();
  }
});
