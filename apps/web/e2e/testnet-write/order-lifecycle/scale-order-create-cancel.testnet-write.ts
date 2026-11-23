import BigNumber from "bignumber.js";

import { PERPS_ORDER_TYPE_TEST_ID } from "../../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../../fixtures/testnetWrite";
import {
  beginSubmissionTracking,
  cancelExactOrder,
  cleanupOrderAttempt,
  connectAndEnableTrading,
  orderCloids,
  readMarkPrice,
  restingOids,
  sizeForNotional,
  submissionAttempt,
  submitConfirmed,
} from "./testnetOrderHelpers";

const SCALE_ORDER_COUNT = 3;

/**
 * 场景：BTC Scale 将总量展开成三笔被动限价单并真实签名提交。
 * 前置：价格区间为 mark 的 45%–50%，三笔均远离盘口。
 * 动作：填写 Scale range/count/skew，确认一次，按返回的三个 oid 逐一撤销。
 * 断言：请求有三条唯一 cloid；响应有三个 resting oid；三行均可精确撤销。
 * 安全/清理：finally 只撤本场景返回的 oid；禁止 Cancel All。
 */
test("testnet 写路径：BTC Scale 三笔被动单提交并精确撤销", async ({ page }) => {
  test.setTimeout(300_000);
  const createdOids: number[] = [];
  const attempt = submissionAttempt();

  await page.goto("/en-US/trade/BTC");
  await connectAndEnableTrading(page);
  await beginSubmissionTracking(attempt);
  const mark = await readMarkPrice(page);
  const start = mark.multipliedBy("0.45").decimalPlaces(0, BigNumber.ROUND_FLOOR);
  const end = mark.multipliedBy("0.5").decimalPlaces(0, BigNumber.ROUND_FLOOR);

  try {
    await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro).click();
    await page.getByRole("menuitem", { name: "Scale", exact: true }).click();
    // 三个子单各自受 $10 最小名义值约束；按最低价预留每腿 $12。
    await page.getByTestId("size-input").fill(sizeForNotional(start, "36"));
    await page.getByTestId("scale-start-input").fill(start.toFixed(0));
    await page.getByTestId("scale-end-input").fill(end.toFixed(0));
    await page.getByTestId("scale-orders-input").fill(String(SCALE_ORDER_COUNT));
    await page.getByTestId("scale-skew-input").fill("1");

    const { payload, response } = await submitConfirmed(page, "buy", "order", attempt);
    expect(orderCloids(response.request())).toHaveLength(SCALE_ORDER_COUNT);
    createdOids.push(...restingOids(payload));
    expect(
      createdOids,
      `TESTNET_WRITE_RESULT: Scale 未全部 resting：${JSON.stringify(payload)}`,
    ).toHaveLength(SCALE_ORDER_COUNT);
    for (const oid of [...createdOids]) {
      await cancelExactOrder(page, oid);
      createdOids.splice(createdOids.indexOf(oid), 1);
    }
    attempt.cloids = [];
  } finally {
    for (const oid of [...createdOids]) await cancelExactOrder(page, oid);
    if (attempt.placementSent) await cleanupOrderAttempt(page, attempt);
  }
});
