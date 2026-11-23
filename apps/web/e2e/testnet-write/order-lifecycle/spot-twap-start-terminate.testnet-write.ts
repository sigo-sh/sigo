import BigNumber from "bignumber.js";

import { SPOT_ORDER_TYPE_TEST_ID } from "../../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../../fixtures/testnetWrite";
import {
  cleanupSpotTwaps,
  confirmPendingSubmission,
  connectAndEnableTrading,
  readMarkPrice,
  submissionAttempt,
  terminateExactSpotTwap,
  twapId,
} from "./testnetOrderHelpers";

const PURR_SPOT_ASSET = 10_000;

/**
 * 场景：PURR/USDC 现货 TWAP 真实启动后按权威 twapId 终止。
 * 前置：专用钱包运行前无运行中的现货 TWAP；使用最长 7 天（HL 上限 `m=10080`，SDK schema 只到
 *       1440 ⇒ 证明写路径已走 kernel 共享直发出口）、HL 现货 TWAP 最小名义额 100 USDC 附近的小额总量。
 * 动作：Pro ▸ TWAP，填总量与 7 天时长，确认一次提交 `twapOrder`，立即 Terminate。
 * 断言：请求带 spot asset id（10000+index）与 `m=10080`、回执含 running.twapId；Active 行出现后消失。
 * 安全/清理：finally 只按本场景的 twapId 精确 twapCancel；首个 slice 若已成交会留下少量 PURR
 *           余额（现货无仓位可平，属预期残留，不做额外反向交易）。
 */
test("testnet 写路径：PURR/USDC 现货 TWAP 启动后按 twapId 精确终止", async ({ page }) => {
  test.setTimeout(300_000);
  const attempt = submissionAttempt();

  await page.goto("/en-US/trade/PURR/USDC");
  await connectAndEnableTrading(page);
  const mid = await readMarkPrice(page);
  await page.getByTestId("tab-twap").click();
  await expect(
    page.locator("tr[data-twap-id]"),
    "TESTNET_WRITE_PRECONDITION: 专用钱包运行前不得已有运行中的现货 TWAP",
  ).toHaveCount(0);

  try {
    await page.getByTestId(SPOT_ORDER_TYPE_TEST_ID.pro).click();
    await page.getByTestId(SPOT_ORDER_TYPE_TEST_ID.twap).click();
    // HL 现货 TWAP 名义额下限 100 USDC ⇒ 取 ~115 USDC；子单片量被抬到 ~$10，终止后最多留下首个小额成交。
    const totalSize = new BigNumber("115").dividedBy(mid).integerValue(BigNumber.ROUND_CEIL);
    await page.getByTestId("spot-size-input").fill(totalSize.toFixed(0));
    await page.getByTestId("twap-days-input").fill("7");
    await page.getByTestId("twap-minutes-input").fill("");
    await expect(page.getByTestId("twap-runtime")).toHaveText("7d");

    const submit = page.getByTestId("submit-order");
    await expect(submit).toBeEnabled();
    await submit.click();
    const { payload, response } = await confirmPendingSubmission(
      page,
      "twapOrder",
      attempt,
      "spot-order-confirm-dialog",
    );

    const sentTwap = (
      JSON.parse(response.request().postData() ?? "{}") as {
        readonly action?: { readonly twap?: { readonly a?: number; readonly m?: number } };
      }
    ).action?.twap;
    expect(
      sentTwap?.a,
      `TESTNET_WRITE_RESULT: 现货 TWAP 未使用 spot asset id：${JSON.stringify(sentTwap)}`,
    ).toBe(PURR_SPOT_ASSET);
    expect(sentTwap?.m, "TESTNET_WRITE_RESULT: 7d 现货 TWAP 必须发送 m=10080").toBe(10_080);
    await test.info().attach("spot-twap-seven-day-exchange.json", {
      body: JSON.stringify(
        {
          action: { type: "twapOrder", twap: sentTwap },
          httpStatus: response.status(),
          response: payload,
          capturedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      contentType: "application/json",
    });

    const activeTwapId = twapId(payload);
    await terminateExactSpotTwap(page, activeTwapId);
    attempt.twapIds = [];
  } finally {
    await cleanupSpotTwaps(attempt, PURR_SPOT_ASSET);
  }
});
