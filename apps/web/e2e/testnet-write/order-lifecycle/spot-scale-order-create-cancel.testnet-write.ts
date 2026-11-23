import BigNumber from "bignumber.js";

import { SPOT_ORDER_TYPE_TEST_ID } from "../../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../../fixtures/testnetWrite";
import {
  cancelExactOrder,
  cleanupSpotOrderAttempt,
  confirmPendingSubmission,
  connectAndEnableTrading,
  expectOrderHistoryOid,
  orderCloids,
  readMarkPrice,
  restingOids,
  submissionAttempt,
} from "./testnetOrderHelpers";

const SCALE_ORDER_COUNT = 3;
const PURR_SPOT_ASSET = 10_000;

/**
 * 场景：PURR/USDC Spot Scale 将总量展开成三笔被动限价单并真实签名提交。
 * 前置：价格区间为 mid 的 45%–50%，三笔均远离盘口且每腿名义值超过 $10。
 * 动作：填写 Scale range/count/skew，确认一次，按返回的三个 oid 逐一撤销。
 * 断言：请求有三条唯一 cloid；响应有三个 resting oid；三行均可精确撤销。
 * 安全/清理：finally 只撤本场景返回的 oid/cloid；禁止 Cancel All。
 */
test("testnet 写路径：PURR/USDC Spot Scale 三笔被动单提交并精确撤销", async ({ page }) => {
  test.setTimeout(300_000);
  const createdOids: number[] = [];
  const attempt = submissionAttempt();

  await page.goto("/en-US/trade/PURR/USDC");
  await connectAndEnableTrading(page);
  const mid = await readMarkPrice(page);
  const start = mid.multipliedBy("0.45").precision(5, BigNumber.ROUND_FLOOR);
  const end = mid.multipliedBy("0.5").precision(5, BigNumber.ROUND_FLOOR);
  const totalSize = new BigNumber("39")
    .dividedBy(start)
    .dividedToIntegerBy(SCALE_ORDER_COUNT)
    .plus(1)
    .multipliedBy(SCALE_ORDER_COUNT);

  try {
    await page.getByTestId(SPOT_ORDER_TYPE_TEST_ID.pro).click();
    await page.getByTestId("conditional-order-menu").getByText("Scale", { exact: true }).click();
    await page.getByTestId("spot-size-input").fill(totalSize.toFixed(0));
    await page.getByTestId("spot-scale-start-input").fill(start.toFixed());
    await page.getByTestId("spot-scale-end-input").fill(end.toFixed());
    await page.getByTestId("spot-scale-orders-input").fill(String(SCALE_ORDER_COUNT));
    await page.getByTestId("spot-scale-skew-input").fill("1");

    const submit = page.getByTestId("submit-order");
    await expect(submit).toBeEnabled();
    await submit.click();
    const { payload, response } = await confirmPendingSubmission(
      page,
      "order",
      attempt,
      "spot-order-confirm-dialog",
    );
    const cloids = orderCloids(response.request());
    expect(cloids).toHaveLength(SCALE_ORDER_COUNT);
    expect(new Set(cloids).size).toBe(SCALE_ORDER_COUNT);
    createdOids.push(...restingOids(payload));
    expect(
      createdOids,
      `TESTNET_WRITE_RESULT: Spot Scale 未全部 resting：${JSON.stringify(payload)}`,
    ).toHaveLength(SCALE_ORDER_COUNT);
    await page.getByTestId("tab-orders").click();
    for (const oid of createdOids) {
      await expect(page.locator(`tr[data-order-oid="${oid}"]`)).toBeVisible({ timeout: 60_000 });
    }
    for (const oid of [...createdOids]) {
      await cancelExactOrder(page, oid);
      createdOids.splice(createdOids.indexOf(oid), 1);
      await expectOrderHistoryOid(page, oid);
    }
    attempt.cloids = [];
  } finally {
    try {
      for (const oid of [...createdOids]) await cancelExactOrder(page, oid);
    } finally {
      if (attempt.placementSent) await cleanupSpotOrderAttempt(page, attempt, PURR_SPOT_ASSET);
    }
  }
});
