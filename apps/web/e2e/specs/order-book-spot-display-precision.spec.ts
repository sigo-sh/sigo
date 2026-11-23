import { expect, test } from "../fixtures/test";

/**
 * 场景：PURR 粗档的盘口价格列保持市场 mid 显示精度。
 * 前置：密闭网注入 PURR=5.01 的 assetCtx 与真实 L2 形状。
 * 动作：默认档切到 0.1。
 * 断言：两侧真实非空价格恒为四位，6.0000/5.0000，不按 grouping 剥尾零。
 */
test.use({
  hlMock: {
    ws: {
      activeAssetCtx: {
        channel: "activeSpotAssetCtx",
        data: {
          coin: "PURR/USDC",
          ctx: {
            coin: "PURR/USDC",
            midPx: "5.01",
            markPx: "5.01",
            prevDayPx: "5",
            dayNtlVlm: "100",
            circulatingSupply: "100",
          },
        },
      },
      l2: {
        channel: "l2",
        data: {
          s: {
            coin: "PURR/USDC",
            time: 1,
            levels: [[{ px: "5.01", sz: "2", n: 1 }], [{ px: "6", sz: "3", n: 1 }]],
          },
        },
      },
    },
  },
});

test("PURR 粗档价格列恒四位", async ({ page, hlMockHandle }) => {
  await page.setViewportSize({ width: 1716, height: 873 });
  await page.goto("/en-US/trade/PURR/USDC");
  const prices = page.getByTestId("order-book-price");
  await expect(prices).toHaveCount(2);
  await expect(prices).toHaveText(["6.0000", "5.0100"]);
  await page.getByTestId("grouping-select").click();
  await page.getByRole("option", { name: "0.1", exact: true }).click();
  await expect(page.getByTestId("grouping-select")).toHaveText("0.1");
  // 夹具不会执行交易所聚合：显式推入粗档服务端 snapshot。
  hlMockHandle.emitWs("l2", {
    channel: "l2",
    data: {
      s: {
        coin: "PURR/USDC",
        time: 2,
        levels: [[{ px: "5", sz: "2", n: 1 }], [{ px: "6", sz: "3", n: 1 }]],
      },
    },
  });
  await expect(prices).toHaveCount(2);
  await expect(prices).toHaveText(["6.0000", "5.0000"]);
});
