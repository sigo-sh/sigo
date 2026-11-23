import BigNumber from "bignumber.js";

import { PERPS_ORDER_TYPE_TEST_ID } from "../../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../../fixtures/testnetWrite";
import { expectSuccessToast } from "../../helpers";
import {
  beginSubmissionTracking,
  cancelExactOrder,
  cleanupOrderAttempt,
  connectAndEnableTrading,
  expectOrderHistoryOid,
  orderCloids,
  readMarkPrice,
  restingOids,
  submissionAttempt,
  submitConfirmed,
} from "./testnetOrderHelpers";

const ORDER_NOTIONAL_USD = process.env["E2E_TESTNET_ORDER_NOTIONAL_USD"] ?? "12";

function restingOid(payload: unknown): number {
  const oid = restingOids(payload)[0];
  if (oid === undefined) {
    throw new Error(`TESTNET_WRITE_RESULT: 下单未返回 resting oid：${JSON.stringify(payload)}`);
  }
  return oid;
}

/**
 * 场景：专用钱包在 Sigla testnet 完成连接、授权、BTC 被动限价单创建与精确撤单。
 * 前置：fresh context；本地 DEV_AUTO_AUTH dev server（DEV_WALLET_PK = 专用钱包），钱包有 testnet 交易余额。
 * 动作：Enable trading（如需）→ 以 mark 价 50% 下 GTC 买单 → 按 oid 撤单。
 * 断言：订单回执含 resting oid；Open Orders 出现同 oid 行；撤单回执为 success；该行消失。
 * 清理：finally 只撤本场景创建的 oid，禁止 cancel-all / close-all。
 */
test("testnet 写路径：连接授权后创建并精确撤销 BTC 限价单", async ({ page }) => {
  test.setTimeout(180_000);
  let createdOid: number | undefined;
  const attempt = submissionAttempt();

  await page.goto("/en-US/trade/BTC");
  await connectAndEnableTrading(page);
  await beginSubmissionTracking(attempt);

  const markPrice = await readMarkPrice(page);
  const limitPrice = markPrice
    .multipliedBy("0.5")
    .decimalPlaces(0, BigNumber.ROUND_FLOOR)
    .toFixed(0);
  const size = new BigNumber(ORDER_NOTIONAL_USD)
    .dividedBy(limitPrice)
    .decimalPlaces(5, BigNumber.ROUND_CEIL)
    .toFixed(5);

  try {
    await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.limit).click();
    await page.getByTestId("price-input").fill(limitPrice);
    await page.getByTestId("size-input").fill(size);

    const { payload, response } = await submitConfirmed(page, "buy", "order", attempt);
    expect(orderCloids(response.request()), "限价单应生成唯一 cloid").toHaveLength(1);
    createdOid = restingOid(payload);

    await expectSuccessToast(page, 30_000);
    await page.getByTestId("tab-orders").click();
    const row = page.locator(`tr[data-order-oid="${createdOid}"]`);
    await expect(row).toBeVisible();
    await expect(row.getByTestId("order-coin")).toContainText("BTC");

    const canceledOid = createdOid;
    await cancelExactOrder(page, canceledOid);
    createdOid = undefined;
    attempt.cloids = [];
    await expectOrderHistoryOid(page, canceledOid);
  } finally {
    if (createdOid !== undefined || attempt.placementSent) {
      await cleanupOrderAttempt(page, attempt);
    }
  }
});
