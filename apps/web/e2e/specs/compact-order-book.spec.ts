import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";

/**
 * 场景：compact Perps / Spot 页签盘口与官方并排形态一致，宽屏入口保留原布局。
 * 前置：密闭 HL 录制基线，双侧非空盘口，桌面 Limit 草稿价格 1234.5、数量空。
 * 动作：跨 1000/740px 与 900/1170px 高度读盘口，切单位/grouping，再返回宽屏并进入 spot。
 * 断言：Total / Price / Price / Total、每侧固定 15 档、最优价首行、无 Size/Spread，
 *       深度从中线向外、第 15 档完整可达；只读点击不改草稿；1001px 三布局保持原契约。
 * 安全/清理：只编辑本地草稿/展示偏好，无 exchange 请求；context 随用例销毁。
 */
test("compact 并排盘口固定 15+15 档且只读，1001px 保留桌面三布局", async ({
  page,
  hlMockHandle,
}) => {
  let exchangeRequests = 0;
  page.on("request", (request) => {
    if (/\/exchange$/.test(request.url())) exchangeRequests += 1;
  });
  await page.setViewportSize({ width: 1001, height: 900 });
  await page.goto("/en-US/trade/ETH");
  await page.getByTestId("price-input").fill("1234.5");
  await page.getByTestId("size-input").fill("");

  for (const viewport of [
    { width: 1000, height: 1170 },
    { width: 740, height: 1170 },
    { width: 1000, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.getByTestId("compact-tab-orderbook").click();
    await expectCompactBook(page, "ETH");
    await page
      .locator('[data-side="bid"][data-testid="order-book-row"]')
      .first()
      .getByTestId("order-book-price")
      .click();
    await page
      .locator('[data-side="ask"][data-testid="order-book-row"]')
      .first()
      .getByTestId("order-book-total")
      .click();
  }

  await page.setViewportSize({ width: 1001, height: 900 });
  await expect(page.getByTestId("price-input")).toHaveValue("1234.5");
  await expect(page.getByTestId("size-input")).toHaveValue("");
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.getByTestId("compact-tab-orderbook").click();
  const baseTotals = await page.getByTestId("order-book-total").allTextContents();
  await page.getByTestId("unit-select").click();
  await page.getByRole("option", { name: "USDC", exact: true }).click();
  await expectCompactBook(page, "USDC");
  await expect(page.getByTestId("order-book-total")).not.toHaveText(baseTotals);
  await page.getByTestId("grouping-select").click();
  const option = page.getByRole("option").nth(1);
  const label = await option.innerText();
  await option.click();
  await expect(page.getByTestId("grouping-select")).toHaveText(label);
  await expectCompactBook(page, "USDC");

  await page.setViewportSize({ width: 1001, height: 900 });
  await expect(page.getByTestId("order-book-row")).toHaveCount(22);
  await expect(page.getByTestId("order-book-price-bar")).toHaveCount(1);
  await expect(page.getByTestId("order-book-size").first()).toBeVisible();
  // < 1440 盘口与成交合并为 tab：Stacked / Large 置灰并给出原因（ADR-0199 §4）。
  await page.getByTestId("market-panel-layout-menu").click();
  await expect(page.getByTestId("market-panel-layout-stacked")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(page.getByTestId("market-panel-layout-large")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(page.getByTestId("market-panel-layout-narrow-hint")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("market-panel-layout-narrow-hint")).toBeHidden();

  // Stacked / Large 只在 ≥ 1440 可选。
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [layout, rows] of [
    ["stacked", 14],
    ["large", 22],
  ] as const) {
    await page.getByTestId("market-panel-layout-menu").click();
    await page.getByTestId(`market-panel-layout-${layout}`).click();
    await expect(page.getByTestId(`market-panel-layout-${layout}`)).toBeHidden();
    await expect(page.getByTestId("order-book-row")).toHaveCount(rows);
    await expect(page.getByTestId("order-book-price-bar")).toHaveCount(1);
    await expect(page.getByTestId("order-book-size").first()).toBeVisible();
  }

  await page.setViewportSize({ width: 740, height: 1170 });
  await page.goto("/en-US/trade/PURR/USDC");
  await page.getByTestId("compact-tab-orderbook").click();
  // 默认录制只有 Perps 参考价；Spot 段明确推入当前市场 mid 与两侧 snapshot。
  await expect.poll(() => hlMockHandle.wsSubscriberCount("activeAssetCtx")).toBeGreaterThan(0);
  hlMockHandle.emitWs("activeAssetCtx", {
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
  });
  await expect.poll(() => hlMockHandle.wsSubscriberCount("l2")).toBeGreaterThan(0);
  hlMockHandle.emitWs("l2", {
    channel: "l2",
    data: {
      s: {
        coin: "PURR/USDC",
        time: 1,
        levels: [[{ px: "5", sz: "2", n: 1 }], [{ px: "6", sz: "3", n: 1 }]],
      },
    },
  });
  await expectCompactBook(page, "USDC");
  expect(exchangeRequests).toBe(0);
});

async function expectCompactBook(page: Page, unit: string): Promise<void> {
  const panel = page.getByTestId("trade-market-panel");
  await expect(panel.getByTestId("order-book-price").first()).toHaveText(/\d/);
  const columns = await panel
    .getByTestId("order-book-header")
    .evaluate((header) =>
      Array.from(header.lastElementChild?.children ?? [], (cell) => cell.textContent),
    );
  expect(columns).toEqual([`Total (${unit})`, "Price", "Price", `Total (${unit})`]);
  await expect(panel.getByTestId("order-book-price-bar")).toHaveCount(0);
  await expect(panel.getByTestId("order-book-size")).toHaveCount(0);
  await expect(panel.getByTestId("order-book-rows").getByRole("button")).toHaveCount(0);

  const geometry = await panel.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return [...element.querySelectorAll<HTMLElement>('[data-testid="order-book-list"]')].map(
      (list) => {
        const rows = [...list.querySelectorAll<HTMLElement>('[data-testid="order-book-row"]')];
        const first = rows[0]!;
        const last = rows[14]!;
        const bar = first.querySelector<HTMLElement>("[data-depth-ratio]")!;
        return {
          side: list.dataset["side"],
          count: rows.length,
          nonempty: rows.filter((row) => row.dataset["empty"] !== "true").length,
          top: first.getBoundingClientRect().top,
          lastInside: last.getBoundingClientRect().bottom <= rect.bottom + 0.5,
          lastInViewport: last.getBoundingClientRect().bottom <= innerHeight,
          left: list.getBoundingClientRect().left,
          height: last.getBoundingClientRect().height,
          price: first.querySelector('[data-testid="order-book-price"]')?.textContent,
          barLeft: bar.getBoundingClientRect().left,
          barRight: bar.getBoundingClientRect().right,
          rowLeft: first.getBoundingClientRect().left,
          rowRight: first.getBoundingClientRect().right,
        };
      },
    );
  });
  expect(
    geometry.map(({ side, count, lastInside, lastInViewport, height }) => ({
      side,
      count,
      lastInside,
      lastInViewport,
      height,
    })),
  ).toEqual([
    { side: "bid", count: 15, lastInside: true, lastInViewport: true, height: 23 },
    { side: "ask", count: 15, lastInside: true, lastInViewport: true, height: 23 },
  ]);
  const [bid, ask] = geometry;
  expect(bid!.nonempty).toBeGreaterThan(0);
  expect(ask!.nonempty).toBeGreaterThan(0);
  expect(bid!.price).toMatch(/\d/);
  expect(ask!.price).toMatch(/\d/);
  expect(bid!.left).toBeLessThan(ask!.left);
  expect(bid!.top).toBe(ask!.top);
  expect(bid!.barRight).toBeCloseTo(bid!.rowRight, 1);
  expect(ask!.barLeft).toBeCloseTo(ask!.rowLeft, 1);
}
