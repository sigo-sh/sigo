import type { Page } from "@playwright/test";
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

const VARIANTS = [
  { label: "Stop Limit", side: "buy", multiplier: "2", needsLimit: true },
  { label: "Stop Market", side: "buy", multiplier: "2", needsLimit: false },
  { label: "Take Profit Limit", side: "buy", multiplier: "0.5", needsLimit: true },
  { label: "Take Profit Market", side: "buy", multiplier: "0.5", needsLimit: false },
] as const;

async function replaceNumberField(page: Page, testid: string, value: string): Promise<void> {
  const input = page.getByTestId(testid);
  // NumberField 聚焦时会从格式化展示值切回 raw；先等该 render 落地再替换，避免自动化输入追加旧值。
  await input.focus();
  await input.clear();
  await expect(input).toHaveValue("");
  await input.fill(value);
  await expect(input).toHaveValue(value);
}

/**
 * 场景：四种独立条件单逐一完成真实签名、权威查询与精确撤单。
 * 前置：BTC mark 可读；触发价放在 mark 的 50%/200%，避免测试期间意外触发。
 * 动作：Stop/Take Profit × Limit/Market 各提交一次，以原 cloid 查询 oid 并撤销。
 * 断言：每次请求恰有一个 cloid；orderStatus 能查到该单；对应 oid 行可精确撤销。
 * 安全/清理：每个变体 finally 只撤自己的 oid；禁止 Cancel All。
 */
test("testnet 写路径：四种 BTC 条件单均可提交并精确撤销", async ({ page }) => {
  test.setTimeout(360_000);
  await page.goto("/en-US/trade/BTC");
  await connectAndEnableTrading(page);
  const mark = await readMarkPrice(page);

  for (const variant of VARIANTS) {
    let oid: number | undefined;
    const attempt = submissionAttempt();
    await beginSubmissionTracking(attempt);
    const trigger = mark
      .multipliedBy(variant.multiplier)
      .decimalPlaces(0, BigNumber.ROUND_FLOOR)
      .toFixed(0);
    try {
      await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro).click();
      await page.getByRole("menuitem", { name: variant.label, exact: true }).click();
      await replaceNumberField(page, "trigger-input", trigger);
      if (variant.needsLimit) await replaceNumberField(page, "price-input", trigger);
      await replaceNumberField(page, "size-input", sizeForNotional(mark));
      const { response } = await submitConfirmed(page, variant.side, "order", attempt);
      const cloids = orderCloids(response.request());
      expect(cloids, `${variant.label} 应生成唯一 cloid`).toHaveLength(1);
      oid = await oidForCloid(page, cloids[0]!);
      await cancelExactOrder(page, oid);
      oid = undefined;
      attempt.cloids = [];
    } finally {
      if (oid !== undefined) await cancelExactOrder(page, oid);
      if (attempt.placementSent) await cleanupOrderAttempt(page, attempt);
    }
  }
});
