import { expect, test } from "../fixtures/test";

/**
 * 场景：SIGLA-1167，outcome Spread 使用所选侧未分组最优报价的中点。
 * 前置：录制 May CPI outcome 目录；盘口价取票面同刻 wire 0.79 / 0.919。
 * 动作：Yes → 粗分组 → No，粗分组更新只推展示源，未分组源保持不变。
 * 断言：非空盘口、Yes 15.097% / No 88.660%，Spread 恒 0.129。
 * 安全/清理：HL 全网密闭 mock，只读，不提交交易。
 */
const rawBook = {
  coin: "#102180",
  time: 1,
  levels: [[{ px: "0.79", sz: "2", n: 1 }], [{ px: "0.919", sz: "3", n: 1 }]],
};

test.use({
  hlMock: {
    ws: {
      l2Book: { channel: "l2Book", data: rawBook },
      l2: { channel: "l2", data: { s: rawBook } },
    },
  },
});

test("outcome Yes/No Spread 使用未分组同侧报价，切粗分组不改变", async ({ page, hlMockHandle }) => {
  await page.goto("/en-US/trade/may-cpi-year-over-year-below-43-yes");
  const book = page.getByTestId("order-book");
  const percent = book.getByTestId("price-bar-percentage");
  const spread = book.getByTestId("price-bar-value");
  await expect(page.getByTestId("market-header")).toHaveAttribute("data-outcome-coin", "#102180");
  await expect(page.getByTestId("tab-orderbook")).toHaveAttribute("aria-selected", "true");
  await expect(book.getByRole("button", { name: "bid price 0.79000", exact: true })).toBeVisible();
  await expect(percent).toHaveText("15.097%");
  await expect(spread).toHaveText("0.129");
  await expect.poll(() => hlMockHandle.wsSubscriberCount("l2Book")).toBe(1);

  await book.getByTestId("grouping-select").click();
  await page.getByRole("option").last().click();
  await expect(book.getByTestId("grouping-select")).toHaveText("0.01");
  hlMockHandle.emitWs("l2", {
    channel: "l2",
    data: {
      s: {
        ...rawBook,
        time: 2,
        levels: [[{ px: "0.79", sz: "2", n: 1 }], [{ px: "0.92", sz: "3", n: 1 }]],
      },
    },
  });
  await expect(book.getByRole("button", { name: "ask price 0.92000", exact: true })).toBeVisible();
  await expect(percent).toHaveText("15.097%");
  await expect(spread).toHaveText("0.129");
  await page.getByRole("radio").nth(1).click();
  await expect(page.getByRole("radio").nth(1)).toHaveAttribute("aria-checked", "true");
  await expect(percent).toHaveText("88.660%");
  await expect(spread).toHaveText("0.129");
  await book.getByTestId("grouping-select").click();
  await page.getByRole("option").first().click();
  await expect(book.getByTestId("grouping-select")).toHaveText("0.00001");
  hlMockHandle.emitWs("l2", { channel: "l2", data: { s: { ...rawBook, time: 3 } } });
  await expect(book.getByRole("button", { name: "bid price 0.08100", exact: true })).toBeVisible();
  await expect(percent).toHaveText("88.660%");
  await expect(spread).toHaveText("0.129");
  await expect.poll(() => hlMockHandle.wsSubscriberCount("l2Book")).toBe(1);
});
