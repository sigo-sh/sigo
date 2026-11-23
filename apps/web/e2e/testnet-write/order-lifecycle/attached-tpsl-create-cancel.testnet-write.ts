import BigNumber from "bignumber.js";

import { PERPS_ORDER_TYPE_TEST_ID } from "../../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../../fixtures/testnetWrite";
import {
  beginSubmissionTracking,
  cancelExactOrder,
  cleanupOrderAttempt,
  connectAndEnableTrading,
  oidForCloid,
  orderCloids,
  readMarkPrice,
  sizeForNotional,
  submissionAttempt,
  submitConfirmed,
} from "./testnetOrderHelpers";

/**
 * 场景：被动 BTC 入场限价单携带 normalTpsl 的 TP/SL 两腿提交。
 * 前置：parent 价格为 mark 50%，TP/SL 相对 parent 合法且不会成交。
 * 动作：填写 parent + TP + SL，单次确认后按三条稳定 cloid 查 oid 并逐一撤销。
 * 断言：同一 order action 含 parent/TP/SL 三条 cloid；三条均可由 orderStatus 查询。
 * 安全/清理：finally 只撤本次三条 oid；禁止 Cancel All。
 */
test("testnet 写路径：BTC attached TP/SL 三腿提交并精确撤销", async ({ page }) => {
  test.setTimeout(300_000);
  const createdOids: number[] = [];
  const attempt = submissionAttempt();

  await page.goto("/en-US/trade/BTC");
  await connectAndEnableTrading(page);
  await beginSubmissionTracking(attempt);
  const mark = await readMarkPrice(page);
  const parentPrice = mark.multipliedBy("0.5").decimalPlaces(0, BigNumber.ROUND_FLOOR);
  const takeProfit = parentPrice.multipliedBy("1.25").decimalPlaces(0, BigNumber.ROUND_FLOOR);
  const stopLoss = parentPrice.multipliedBy("0.75").decimalPlaces(0, BigNumber.ROUND_FLOOR);

  try {
    await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.limit).click();
    await page.getByTestId("price-input").fill(parentPrice.toFixed(0));
    // 最低的 SL 腿仍需 ≥$10；parent 用 $16，使 75% trigger 腿约 $12。
    await page.getByTestId("size-input").fill(sizeForNotional(parentPrice, "16"));
    await page.getByTestId("tpsl-checkbox").click();
    await page.getByTestId("tp-trigger-input").fill(takeProfit.toFixed(0));
    await page.getByTestId("sl-trigger-input").fill(stopLoss.toFixed(0));

    const { response } = await submitConfirmed(page, "buy", "order", attempt);
    const cloids = orderCloids(response.request());
    expect(cloids, "attached TP/SL 应生成 parent/TP/SL 三条稳定 cloid").toHaveLength(3);
    for (const cloid of cloids) createdOids.push(await oidForCloid(page, cloid));
    // 先撤子腿、最后撤 parent，避免 parent 撤销联动后子腿已不存在。
    for (const oid of [...createdOids].reverse()) {
      await cancelExactOrder(page, oid);
      createdOids.splice(createdOids.indexOf(oid), 1);
    }
    attempt.cloids = [];
  } finally {
    for (const oid of [...createdOids].reverse()) await cancelExactOrder(page, oid);
    if (attempt.placementSent) await cleanupOrderAttempt(page, attempt);
  }
});
