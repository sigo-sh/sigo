import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

/**
 * Reverse 确认弹窗的交易摘要护栏（SIGLA-1030，SIGLA-261 回归）。
 * 双卡结构归设计稿（ADR-0061 轴一），但 Size(2×) / Price Market / Est. Liquidation Price 三行是
 * HL parity——bc60e97d4 按稿还原时把它们冲掉过，这里在浏览器层钉住。录制持仓是 ETH 多仓 0.01。
 */
const account = scenarios.accountWithPositions();

test.use({
  hlMock: {
    info: { clearinghouseState: account.info },
    ...(account.ws ? { ws: { clearinghouseState: account.ws } } : {}),
  },
});

test("Reverse 弹窗：双卡下展示实际下单量 2×、Price Market、反手后 Est. Liquidation Price", async ({
  page,
}) => {
  await page.goto("/en-US/trade/ETH");
  await page.getByTestId("tab-positions").click();
  await expect(page.getByTestId("positions-view")).toBeVisible();

  await page.getByTestId("pos-reverse").first().click();
  const dialog = page.getByTestId("reverse-dialog");
  await expect(dialog).toBeVisible();

  // 轴一（稿）：双卡仍在，to 卡是反手**后**的持仓量（= 原仓量）
  await expect(dialog.getByTestId("reverse-from")).toContainText("0.0100 ETH");
  await expect(dialog.getByTestId("reverse-to")).toContainText("0.0100 ETH");

  // parity 轴：实际下单量 = 2× 仓位
  await expect(dialog.getByTestId("reverse-order-size")).toHaveText("0.0200 ETH");
  await expect(dialog.getByTestId("reverse-price")).toHaveText("Market");
  await expect(dialog.getByText("Est. Liquidation Price")).toBeVisible();
  // 求解器已跑（不是缺摘要的 —）：数值或无解时的 N/A
  await expect(dialog.getByTestId("reverse-est-liq")).toHaveText(/^(N\/A|[\d,]+(\.\d+)?)$/);
});
