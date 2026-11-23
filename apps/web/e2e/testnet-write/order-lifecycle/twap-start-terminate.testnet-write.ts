import { PERPS_ORDER_TYPE_TEST_ID } from "../../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../../fixtures/testnetWrite";
import {
  beginSubmissionTracking,
  cleanupActiveTwaps,
  cleanupBtcPosition,
  connectAndEnableTrading,
  readMarkPrice,
  sizeForNotional,
  submissionAttempt,
  submitConfirmed,
  terminateExactTwap,
  twapId,
} from "./testnetOrderHelpers";

/**
 * 场景：BTC TWAP 真实启动后立即按 twapId 终止。
 * 前置：专用钱包没有 BTC 仓位；使用 7 天上界、小额总量。
 * 动作：启动 TWAP，等待 Active 表出现精确 twapId 行，立即 Terminate。
 * 断言：请求真实携带 m=10080，回执含 running.twapId；对应 Active 行出现后消失。
 * 安全/清理：finally 精确终止该 twapId；若首个 slice 已成交，仅关闭 BTC 仓位。
 */
test("testnet 写路径：BTC TWAP 启动后按 twapId 精确终止", async ({ page }) => {
  test.setTimeout(300_000);
  let activeTwapId: number | undefined;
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
  await page.getByTestId("tab-twap").click();
  await expect(
    page.locator("tr[data-twap-id]"),
    "TESTNET_WRITE_PRECONDITION: 专用钱包运行前不得已有 Active TWAP",
  ).toHaveCount(0);

  try {
    await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro).click();
    await page.getByRole("menuitem", { name: "TWAP", exact: true }).click();
    // 总量预留 $110；终止后最多留下首个小额成交。
    await page.getByTestId("size-input").fill(sizeForNotional(mark, "110"));
    await page.getByTestId("twap-days-input").fill("7");
    await page.getByTestId("twap-minutes-input").fill("0");
    const { payload, response } = await submitConfirmed(page, "buy", "twapOrder", attempt);
    const request = response.request().postDataJSON() as {
      readonly action?: { readonly twap?: { readonly m?: number } };
    };
    expect(request.action?.twap?.m, "TESTNET_WRITE_RESULT: 7d TWAP 必须发送 m=10080").toBe(10_080);
    await test.info().attach("twap-seven-day-exchange.json", {
      body: JSON.stringify(
        {
          action: request.action,
          httpStatus: response.status(),
          response: payload,
          capturedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      contentType: "application/json",
    });
    activeTwapId = twapId(payload);
    await terminateExactTwap(page, activeTwapId);
    activeTwapId = undefined;
  } finally {
    await cleanupActiveTwaps(attempt);
    await cleanupBtcPosition();
  }
});
