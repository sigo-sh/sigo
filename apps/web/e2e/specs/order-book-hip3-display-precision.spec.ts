import { expect, test } from "../fixtures/test";
import { acknowledgeHip3Disclaimer } from "../helpers";

/**
 * 场景：HIP-3 的 L2 早于当前 assetCtx mid，默认 allMids 无 builder coin。
 * 前置：密闭网注入 ez:ETH meta、mid=null、两侧 L2；无真实交易。
 * 动作：推入 mid，再进入 ≤1000px 盘口页签。
 * 断言：mid 迟到前有 chrome 无真实价格；首个价格列即一位；compact 仍为一位。
 */
test.use({
  hlMock: {
    info: {
      perpDexs: [null, { name: "ez" }],
      allPerpMetas: [
        {
          universe: [{ name: "ETH", szDecimals: 4, maxLeverage: 25, marginTableId: 25 }],
          marginTables: [],
          collateralToken: 0,
        },
        {
          universe: [{ name: "ez:ETH", szDecimals: 4, maxLeverage: 20, marginTableId: 20 }],
          marginTables: [],
          collateralToken: 0,
        },
      ],
    },
    ws: {
      activeAssetCtx: {
        channel: "activeAssetCtx",
        data: {
          coin: "ez:ETH",
          ctx: {
            midPx: null,
            markPx: "1968.4",
            oraclePx: "1968.4",
            prevDayPx: "1968",
            funding: "0",
            openInterest: "1",
            dayNtlVlm: "1",
            premium: "0",
            impactPxs: ["1968.4", "1968.5"],
          },
        },
      },
      allMids: { channel: "allMids", data: { mids: { ETH: "1968.45" } } },
      l2: {
        channel: "l2",
        data: {
          s: {
            coin: "ez:ETH",
            time: 1,
            levels: [[{ px: "1968.4", sz: "2", n: 1 }], [{ px: "1968.5", sz: "3", n: 1 }]],
          },
        },
      },
    },
  },
});

// 本 spec 只验 HIP-3 行情装配；首访阻断弹窗（SIGLA-1233）预先确认掉。
test.beforeEach(async ({ page }) => {
  await acknowledgeHip3Disclaimer(page);
});

test("HIP-3 迟到 mid 的首次价格与 compact 同口径", async ({ page, hlMockHandle }) => {
  await page.setViewportSize({ width: 1716, height: 873 });
  await page.goto("/en-US/trade/ez:ETH");
  await expect(page.getByTestId("grouping-select")).toBeEnabled();
  const prices = page.getByTestId("order-book-price");
  await expect(prices).toHaveCount(0);
  await expect.poll(() => hlMockHandle.wsSubscriberCount("activeAssetCtx")).toBeGreaterThan(0);
  hlMockHandle.emitWs("activeAssetCtx", {
    channel: "activeAssetCtx",
    data: {
      coin: "ez:ETH",
      ctx: {
        midPx: "1968.45",
        markPx: "1968.4",
        oraclePx: "1968.4",
        prevDayPx: "1968",
        funding: "0",
        openInterest: "1",
        dayNtlVlm: "1",
        premium: "0",
        impactPxs: ["1968.4", "1968.5"],
      },
    },
  });
  await expect(prices).toHaveCount(2);
  await expect(prices).toHaveText(["1,968.5", "1,968.4"]);
  await page.setViewportSize({ width: 1000, height: 1170 });
  await page.getByTestId("compact-tab-orderbook").click();
  await expect(prices).toHaveCount(2);
  await expect(prices).toHaveText(["1,968.4", "1,968.5"]);
});
