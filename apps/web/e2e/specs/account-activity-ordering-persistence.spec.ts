import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

const baseOrder = (scenarios.accountWithOrders() as Array<Record<string, unknown>>)[0]!;
const orders = [
  {
    ...baseOrder,
    oid: 101,
    coin: "ETH",
    limitPx: "4000",
    sz: "0.2",
    origSz: "0.2",
    timestamp: 300,
  },
  {
    ...baseOrder,
    oid: 102,
    coin: "BTC",
    limitPx: "50000",
    sz: "0.001",
    origSz: "0.001",
    timestamp: 100,
  },
  {
    ...baseOrder,
    oid: 103,
    coin: "ETH",
    limitPx: "3000",
    sz: "0.3",
    origSz: "0.3",
    timestamp: 200,
  },
];

test.use({ hlMock: { info: { frontendOpenOrders: orders } } });

test("Open Orders 文本、时间、金融列可排序并在刷新后恢复", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");
  await page.getByTestId("tab-orders").click();

  const table = page.getByTestId("orders-table");
  const rowIds = () =>
    table
      .locator("tbody tr[data-order-oid]")
      .evaluateAll((rows) => rows.map((row) => Number(row.getAttribute("data-order-oid"))));

  await table.getByTestId("sort-market").click();
  await expect.poll(rowIds).toEqual([102, 101, 103]);

  await table.getByTestId("sort-time").click();
  await expect.poll(rowIds).toEqual([102, 103, 101]);

  await table.getByTestId("sort-price").click();
  await expect.poll(rowIds).toEqual([103, 101, 102]);
  await table.getByTestId("sort-price").click();
  await expect.poll(rowIds).toEqual([102, 101, 103]);
  await expect(table.getByTestId("sort-price").locator("xpath=ancestor::th")).toHaveAttribute(
    "aria-sort",
    "descending",
  );

  await page.reload();
  await expect.poll(rowIds).toEqual([102, 101, 103]);
  await expect(table.getByTestId("sort-price").locator("xpath=ancestor::th")).toHaveAttribute(
    "aria-sort",
    "descending",
  );
});
