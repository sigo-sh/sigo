import { expect, test } from "../fixtures/test";

const baseOrder = {
  coin: "ETH",
  side: "B",
  sz: "1",
  timestamp: 1,
  triggerCondition: "N/A",
  isTrigger: false,
  triggerPx: "0",
  children: [],
  isPositionTpsl: false,
  reduceOnly: false,
  orderType: "Limit",
  origSz: "1",
  tif: "Gtc",
  cloid: null,
};
const orderPrices = ["2000", "2001", "2300", "2325", "2350", "2375", "2400"];
const L2_BOOK_FRAME = {
  channel: "l2Book",
  data: {
    coin: "ETH",
    time: 1,
    levels: [
      [
        { px: "2400", sz: "1", n: 1 },
        { px: "2300", sz: "1", n: 1 },
        { px: "2000", sz: "1", n: 1 },
      ],
      [
        { px: "2500", sz: "1", n: 1 },
        { px: "2600", sz: "1", n: 1 },
      ],
    ],
  },
} as const;

test.use({
  hlMock: {
    info: {
      frontendOpenOrders: orderPrices.map((limitPx, index) => ({
        ...baseOrder,
        oid: index + 1,
        limitPx,
      })),
    },
    ws: { l2: { channel: "l2", data: { s: L2_BOOK_FRAME.data } }, l2Book: L2_BOOK_FRAME },
  },
});

/**
 * 场景：当前账户七张 ETH bid 挂单在 100 分组盘口标记自己的价位档。
 * 前置：确定性 frontendOpenOrders 与 grouped l2 均由 hlMock 注入。
 * 动作：打开 ETH 盘口并选择 100 grouping。
 * 断言：仅 2000、2300、2400 三个 bid 档渲染 4x4 marker，ask 不误标。
 * 安全/清理：只读 mock 行情与挂单，不签名、不访问真实网络、不创建订单。
 */
test("Order Book 按当前 grouping 标记自己的挂单档位", async ({ page }) => {
  await page.goto("/en-US/trade/ETH");

  await page.getByTestId("grouping-select").click();
  await page.getByRole("option", { name: "100", exact: true }).click();

  const markedRows = page
    .getByTestId("order-book-level-marker")
    .locator("xpath=ancestor::*[@data-testid='order-book-row']");
  await expect(markedRows).toHaveCount(3);
  await expect(markedRows.getByTestId("order-book-price")).toHaveText(["2,400", "2,300", "2,000"]);
  expect(
    await markedRows.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-side"))),
  ).toEqual(["bid", "bid", "bid"]);
});

/**
 * 场景：grouping 切换后 marker 集合按新档距重算，旧档不残留；卖单走 ask 方向。
 * 前置：确定性挂单（买 2001 / 买 2325 / 卖 2450）与固定 grouped l2。
 * 动作：先选 100 分组，再切到 1 分组。
 * 断言：100 档命中 ask 2,500.0 与 bid 2,300.0 / 2,000.0；切到 1 档后三张单都落在盘口没有的
 *       价位，marker 全部消失。
 * 安全/清理：只读 mock 行情与挂单，不签名、不访问真实网络、不创建订单。
 */
test.describe("grouping 切换后重算自己的挂单档位", () => {
  test.use({
    hlMock: {
      info: {
        // 两张买单（2001 / 2325）+ 一张卖单（2450）：卖单按 ask 方向向上取整落 2500。
        frontendOpenOrders: [
          { limitPx: "2001", side: "B" },
          { limitPx: "2325", side: "B" },
          { limitPx: "2450", side: "A" },
        ].map((order, index) => ({ ...baseOrder, oid: index + 1, ...order })),
      },
      ws: { l2: { channel: "l2", data: { s: L2_BOOK_FRAME.data } }, l2Book: L2_BOOK_FRAME },
    },
  });

  test("切到更细的 grouping 后旧档 marker 不残留", async ({ page }) => {
    await page.goto("/en-US/trade/ETH");

    await page.getByTestId("grouping-select").click();
    await page.getByRole("option", { name: "100", exact: true }).click();

    const markedRows = page
      .getByTestId("order-book-level-marker")
      .locator("xpath=ancestor::*[@data-testid='order-book-row']");
    await expect(markedRows).toHaveCount(3);
    await expect(markedRows.getByTestId("order-book-price")).toHaveText([
      "2,500",
      "2,300",
      "2,000",
    ]);
    expect(
      await markedRows.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-side"))),
    ).toEqual(["ask", "bid", "bid"]);

    await page.getByTestId("grouping-select").click();
    await page.getByRole("option", { name: "1", exact: true }).click();

    // 先钉住盘口已重新 ready（切档中途 snapshot 为 undefined、整表清空，
    // 直接断 marker 为 0 会被那个过渡窗喂成假绿）。
    await expect(page.getByTestId("order-book-price")).toHaveCount(5);
    // 1 档下三张单落在 2001 / 2325 / 2450，盘口没有这三行 ⇒ 不能靠旧桶或 raw limitPx 续命。
    await expect(page.getByTestId("order-book-level-marker")).toHaveCount(0);
  });
});
