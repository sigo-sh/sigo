/**
 * 场景：perps/spot 当前支持的全部订单类型使用同一份 origin-local 偏好。
 * 动作：逐项选择并 reload，再跨交易路由往返。
 * 断言：兼容 surface 恢复具体类型；不提交订单、不持久化任何金融输入。
 */
import type { Locator, Page } from "@playwright/test";

import {
  PERPS_ORDER_TYPE_TEST_ID,
  SPOT_ORDER_TYPE_TEST_ID,
} from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

interface OrderTypeControl {
  readonly select: (page: Page) => Promise<void>;
  readonly active: (page: Page) => Locator;
}

function directType(testId: string): OrderTypeControl {
  return {
    select: async (page) => {
      await page.getByTestId(testId).click();
    },
    active: (page) => page.getByTestId(testId),
  };
}

function perpsProType(testId: string): OrderTypeControl {
  return {
    select: async (page) => {
      await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro).click();
      await page.getByTestId(testId).click();
    },
    active: (page) => page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro),
  };
}

function spotProType(testId: string): OrderTypeControl {
  return {
    select: async (page) => {
      await page.getByTestId(SPOT_ORDER_TYPE_TEST_ID.pro).click();
      await page.getByTestId(testId).click();
    },
    active: (page) => page.getByTestId(SPOT_ORDER_TYPE_TEST_ID.pro),
  };
}

/**
 * 整页重载后下单区重新挂上的预算：vite dev 每次重载要重拉上千个模块，实测 10～17s、偶发 >25s；
 * 本文件一共十几次重载，单次断言与整条用例都按这个量级给。
 */
const RELOAD_BUDGET = 60_000;

const PERPS_TYPES: ReadonlyArray<[string, OrderTypeControl]> = [
  ["Limit", directType(PERPS_ORDER_TYPE_TEST_ID.limit)],
  ["Market", directType(PERPS_ORDER_TYPE_TEST_ID.market)],
  ["Stop Limit", perpsProType(PERPS_ORDER_TYPE_TEST_ID.stopLimit)],
  ["Stop Market", perpsProType(PERPS_ORDER_TYPE_TEST_ID.stopMarket)],
  ["Take Limit", perpsProType(PERPS_ORDER_TYPE_TEST_ID.takeLimit)],
  ["Take Market", perpsProType(PERPS_ORDER_TYPE_TEST_ID.takeMarket)],
  ["Scale", perpsProType(PERPS_ORDER_TYPE_TEST_ID.scale)],
  ["TWAP", perpsProType(PERPS_ORDER_TYPE_TEST_ID.twap)],
  ["Chase", perpsProType(PERPS_ORDER_TYPE_TEST_ID.chase)],
];

const SPOT_TYPES: ReadonlyArray<[string, OrderTypeControl]> = [
  ["Market", directType(SPOT_ORDER_TYPE_TEST_ID.market)],
  ["Limit", directType(SPOT_ORDER_TYPE_TEST_ID.limit)],
  ["Scale", spotProType(SPOT_ORDER_TYPE_TEST_ID.scale)],
  ["TWAP", spotProType(SPOT_ORDER_TYPE_TEST_ID.twap)],
  ["Chase", spotProType(SPOT_ORDER_TYPE_TEST_ID.chase)],
];

test("全部 perps 订单类型跨 reload 与 coin 路由往返保留", async ({ page }) => {
  // 9 种类型逐个 reload + 2 次路由往返：vite dev 下单测约 60s，全量套件里更慢，预算给足。
  test.setTimeout(300_000);
  await page.goto("/en-US/trade/ETH");
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toBeVisible({
    timeout: RELOAD_BUDGET,
  });

  for (const [label, control] of PERPS_TYPES) {
    await control.select(page);
    await page.reload();
    await expect(control.active(page)).toContainText(label, { timeout: RELOAD_BUDGET });
  }

  await page.goto("/en-US/trade/BTC");
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toContainText("Chase", {
    timeout: RELOAD_BUDGET,
  });
  await page.goto("/en-US/trade/ETH");
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toContainText("Chase", {
    timeout: RELOAD_BUDGET,
  });
});

test("全部 spot 订单类型跨 reload 与 surface 路由往返保留", async ({ page }) => {
  // 5 种类型逐个 reload + 路由往返，同 perps 用例超出默认 30s 预算。
  test.setTimeout(300_000);
  await page.goto("/en-US/trade/PURR/USDC");
  await expect(page.getByTestId(SPOT_ORDER_TYPE_TEST_ID.pro)).toBeVisible({
    timeout: RELOAD_BUDGET,
  });

  for (const [label, control] of SPOT_TYPES) {
    await control.select(page);
    await page.reload();
    await expect(control.active(page)).toContainText(label, { timeout: RELOAD_BUDGET });
  }

  await page.goto("/en-US/trade/ETH");
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toContainText("Chase", {
    timeout: RELOAD_BUDGET,
  });
  await page.goto("/en-US/trade/PURR/USDC");
  await expect(page.getByTestId(SPOT_ORDER_TYPE_TEST_ID.pro)).toContainText("Chase", {
    timeout: RELOAD_BUDGET,
  });
});

test("Scale/TWAP/Chase 数值草稿在 reload 后回到瞬态默认", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/en-US/trade/ETH");
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toBeVisible({
    timeout: RELOAD_BUDGET,
  });

  await perpsProType(PERPS_ORDER_TYPE_TEST_ID.scale).select(page);
  await page.getByTestId("scale-start-input").fill("2400");
  await page.getByTestId("scale-end-input").fill("2600");
  await page.getByTestId("scale-orders-input").fill("5");
  await page.getByTestId("scale-skew-input").fill("2");
  await page.reload();
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toContainText("Scale", {
    timeout: RELOAD_BUDGET,
  });
  await expect(page.getByTestId("scale-start-input")).toHaveValue("");
  await expect(page.getByTestId("scale-end-input")).toHaveValue("");
  await expect(page.getByTestId("scale-orders-input")).toHaveValue("");
  await expect(page.getByTestId("scale-skew-input")).toHaveValue("1");

  await perpsProType(PERPS_ORDER_TYPE_TEST_ID.twap).select(page);
  await page.getByTestId("twap-days-input").fill("1");
  await page.getByTestId("twap-hours-input").fill("2");
  await page.getByTestId("twap-minutes-input").fill("5");
  await page.reload();
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toContainText("TWAP", {
    timeout: RELOAD_BUDGET,
  });
  await expect(page.getByTestId("twap-days-input")).toHaveValue("");
  await expect(page.getByTestId("twap-hours-input")).toHaveValue("");
  await expect(page.getByTestId("twap-minutes-input")).toHaveValue("30");

  await perpsProType(PERPS_ORDER_TYPE_TEST_ID.chase).select(page);
  await page.getByTestId("chase-distance-toggle").click();
  await page.getByTestId("chase-distance-input").fill("1.25");
  await page.reload();
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toContainText("Chase", {
    timeout: RELOAD_BUDGET,
  });
  await expect(page.getByTestId("chase-distance-toggle")).toBeChecked();
  await expect(page.getByTestId("chase-distance-input")).toHaveValue("");
});
