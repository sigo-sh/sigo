import type { Locator, Page, Route } from "@playwright/test";

import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

const today = new Date();
const fundingHistoryStart = Date.UTC(
  today.getUTCFullYear(),
  today.getUTCMonth(),
  today.getUTCDate() - 3,
  8,
);

const tooltipIntervals = [
  {
    label: "8h",
    bucketMs: 8 * 60 * 60 * 1000,
    parts: { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
  },
  {
    label: "1h",
    bucketMs: 60 * 60 * 1000,
    parts: { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
  },
  { label: "D", bucketMs: 24 * 60 * 60 * 1000, parts: { month: "short", day: "numeric" } },
] satisfies ReadonlyArray<{
  readonly label: string;
  readonly bucketMs: number;
  readonly parts: Intl.DateTimeFormatOptions;
}>;

// 网络边界夹具：覆盖现有 Funding 图所需的每小时历史，运行真实聚合与图表。
test.use({
  timezoneId: "UTC",
  hlMock: {
    info: {
      fundingHistory: Array.from({ length: 48 }, (_, index) => ({
        coin: "BTC",
        fundingRate: index < 16 ? "-0.00002" : "0.00001",
        premium: "0.00002",
        time: fundingHistoryStart + index * 60 * 60 * 1000,
      })),
    },
  },
});

async function expectDocumentWidth(page: Page, width: number) {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        documentClient: document.documentElement.clientWidth,
        documentScroll: document.documentElement.scrollWidth,
        bodyScroll: document.body.scrollWidth,
      })),
    )
    .toEqual({ documentClient: width, documentScroll: width, bodyScroll: width });
}

async function expectUsableInput(input: Locator) {
  await expect(input).toBeVisible();
  await expect(input).toBeEditable();
  await input.focus();
  await expect(input).toBeFocused();
  const rect = await input.evaluate((element) => element.getBoundingClientRect());
  expect(rect.width).toBeGreaterThanOrEqual(80);
  expect(rect.left).toBeGreaterThanOrEqual(0);
  expect(rect.right).toBeLessThanOrEqual(1000);
}

async function expectUsableCta(cta: Locator) {
  await expect(cta).toBeVisible();
  await expect(cta).toBeEnabled();
  await cta.focus();
  await expect(cta).toBeFocused();
  const rect = await cta.evaluate((element) => element.getBoundingClientRect());
  expect(rect.width).toBeGreaterThan(0);
  expect(rect.left).toBeGreaterThanOrEqual(0);
  expect(rect.right).toBeLessThanOrEqual(1000);
}

/**
 * 场景：永续交易页在 1000/1001px 边界切换 compact / desktop 布局。
 * 前置：确定性 HL 行情基线与 DEV_AUTO_AUTH TradingReady，不发送写请求。
 * 动作：1001px 打开桌面交易页，再缩到 1000px；Funding 请求非 429 故障后切换档位、重试恢复，再从 compact Trade 入口进入 Scale 与 TWAP。
 * 断言：文档与 body 无横向溢出；布局分支正确；Header 可见控件不越界；Funding 排除残缺首日并保留两次午夜、双轴 0 对齐、两条非空 monotone 曲线、0 参考线和无圆点的点状 hover，三档 tooltip 的短日期/h23 时分与独立符号色/单行 12px 间距；两类表单输入可编辑。
 * Funding 网络断言：每档非 429 故障仅两次请求、约 2.5s 内进入错误态；Retry 保留 BTC/1h，四种状态图例常驻。
 * 安全/清理：只读行情并编辑本地表单，不点击提交，不签名、不发送 `/exchange`。
 */
test("1000px 使用无横向溢出的 compact 下单承载，1001px 保持 desktop", async ({ page }) => {
  let fundingResponse: "error" | "history" | "empty" = "error";
  const fundingRequests: { coin: string; startTime: number; endTime: number }[] = [];
  const fundingResponses = {
    error: async (route: Route) => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await route.fulfill({ status: 503, body: "Funding unavailable" });
    },
    history: async (route: Route) => route.fallback(),
    empty: async (route: Route) => route.fulfill({ json: [] }),
  };
  await page.route(/hyperliquid(-testnet)?\.xyz\/info$/, async (route) => {
    const body = route.request().postDataJSON() as {
      type: string;
      coin: string;
      startTime: number;
      endTime: number;
    };
    if (body.type !== "fundingHistory") {
      await route.fallback();
      return;
    }
    fundingRequests.push({ coin: body.coin, startTime: body.startTime, endTime: body.endTime });
    await fundingResponses[fundingResponse](route);
  });
  let exchangeRequestCount = 0;
  page.on("request", (request) => {
    if (/\/exchange$/.test(request.url())) exchangeRequestCount += 1;
  });

  await page.setViewportSize({ width: 1001, height: 900 });
  await page.goto("/en-US/trade/BTC");

  await expect(page.getByTestId("responsive-trade-layout")).toHaveAttribute(
    "data-layout-mode",
    "desktop",
  );
  await expect(page.getByTestId("create-order-panel")).toBeVisible();
  await expect(page.getByTestId("mobile-open-buy")).toHaveCount(0);

  await page.setViewportSize({ width: 1000, height: 900 });
  await expect(page.getByTestId("responsive-trade-layout")).toHaveAttribute(
    "data-layout-mode",
    "compact",
  );
  await expect(page.getByTestId("mobile-open-buy")).toBeVisible();
  await expect(page.getByTestId("create-order-panel")).toHaveCount(0);
  await expectDocumentWidth(page, 1000);

  const overflowingHeaderControls = await page
    .getByTestId("sidebar-drawer-bar")
    .evaluate((header) =>
      [...header.querySelectorAll<HTMLElement>("a, button, [role=button]")]
        .filter(
          (element) =>
            element.getClientRects().length > 0 &&
            element.getBoundingClientRect().right > window.innerWidth + 2,
        )
        .map((element) => element.getAttribute("data-testid") ?? element.tagName),
    );
  expect(overflowingHeaderControls).toEqual([]);

  await page.getByTestId("compact-tab-funding").click();
  const fundingPanel = page.getByTestId("funding-chart-panel");
  await expect(fundingPanel).toBeVisible();
  await expect(fundingPanel.getByTestId("funding-chart-loading")).toBeVisible();
  await expect(fundingPanel.getByTestId("funding-chart-legend")).toBeVisible();
  await expect(fundingPanel.getByTestId("funding-chart-error")).toBeVisible({ timeout: 2_500 });
  expect(fundingRequests).toHaveLength(2);
  await expect(fundingPanel.getByTestId("funding-chart-legend")).toBeVisible();
  await fundingPanel.getByRole("radio", { name: "1h", exact: true }).click();
  await expect(fundingPanel.getByTestId("funding-chart-error")).toBeVisible({ timeout: 2_500 });
  expect(fundingRequests).toHaveLength(4);
  fundingResponse = "history";
  await fundingPanel.getByTestId("funding-chart-error").getByRole("button").click();
  await expect(fundingPanel.getByRole("radio", { name: "1h", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(fundingPanel.locator(".recharts-line-curve")).toHaveCount(2);
  expect(fundingRequests.at(-1)?.coin).toBe("BTC");
  expect(fundingRequests.at(-1)!.endTime - fundingRequests.at(-1)!.startTime).toBe(
    7 * 24 * 60 * 60 * 1000,
  );
  await expect(fundingPanel.getByTestId("funding-chart-legend")).toBeVisible();
  for (const curve of await fundingPanel.locator(".recharts-line-curve").all()) {
    await expect(curve).toHaveAttribute("d", /^M.+C/);
  }
  const midnightLabels = [1, 2].map((days) => {
    const date = new Date(fundingHistoryStart);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCDate(date.getUTCDate() + days);
    return `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });
  await expect(fundingPanel.locator('text[orientation="bottom"]')).toHaveText(midnightLabels);
  const zeroLine = fundingPanel.locator(".recharts-reference-line line");
  await expect(zeroLine).toHaveAttribute("stroke-dasharray", "1 4");
  const fundingZeroTick = fundingPanel
    .locator('text[orientation="left"]')
    .filter({ hasText: /^0\.00%$/ });
  const cumulativeZeroTick = fundingPanel
    .locator('text[orientation="right"]')
    .filter({ hasText: /^0\.00%$/ });
  await expect(fundingZeroTick).toBeVisible();
  await expect(cumulativeZeroTick).toBeVisible();
  // SVG 像素坐标只比较几何容差，避免两轴浮点投影末位差异。
  await expect
    .poll(async () =>
      Math.abs(
        Number(await fundingZeroTick.getAttribute("y")) -
          Number(await cumulativeZeroTick.getAttribute("y")),
      ),
    )
    .toBeLessThan(0.001);
  await fundingPanel.locator(".recharts-surface").hover();
  await expect(fundingPanel.getByRole("tooltip")).toBeVisible();
  await expect(fundingPanel.locator(".recharts-tooltip-cursor")).toHaveAttribute(
    "stroke-dasharray",
    "1 4",
  );
  await expect(fundingPanel.locator(".recharts-active-dot")).toHaveCount(0);
  for (const interval of tooltipIntervals) {
    await fundingPanel.getByRole("radio", { name: interval.label, exact: true }).click();
    const surface = fundingPanel.locator(".recharts-surface");
    const rect = await surface.evaluate((element) => ({
      width: element.getBoundingClientRect().width,
      height: element.getBoundingClientRect().height,
    }));
    expect(rect.width).toBeGreaterThan(144);
    expect(rect.height).toBeGreaterThan(0);
    await surface.hover({ position: { x: rect.width - 72, y: rect.height / 2 } });
    const tooltip = fundingPanel.getByRole("tooltip");
    await expect(tooltip).toBeVisible();
    const lastTime = fundingHistoryStart + 47 * 60 * 60 * 1000;
    const expectedDate = new Intl.DateTimeFormat("en-US-u-ca-gregory-hc-h23", {
      ...interval.parts,
      timeZone: "UTC",
    }).format(lastTime - (lastTime % interval.bucketMs));
    await expect(tooltip.locator(":scope > div")).toHaveCount(3);
    await expect(tooltip.locator(":scope > div").first()).toHaveText(expectedDate);
    for (const row of [
      tooltip.locator(":scope > div").nth(1),
      tooltip.locator(":scope > div").nth(2),
    ]) {
      await expect(row.locator(":scope > div").first()).toHaveClass(/text-muted-foreground/);
      await expect(row.locator(":scope > div").last()).toHaveClass(/text-long/);
      await expect(row.locator(":scope > div").last()).toHaveText(/^\d+\.\d{4}%$/);
      const layout = await row.evaluate((element) => {
        const style = getComputedStyle(element);
        const [label, value] = [...element.children].map((child) => child.getBoundingClientRect());
        return {
          display: style.display,
          justify: style.justifyContent,
          gap: style.columnGap,
          sameLine: label?.top === value?.top,
        };
      });
      expect(layout).toEqual({
        display: "flex",
        justify: "space-between",
        gap: "12px",
        sameLine: true,
      });
    }
  }

  await expectDocumentWidth(page, 1000);
  await page.getByTestId("compact-tab-chart").click();

  await page.getByTestId("mobile-open-buy").click();
  await expect(page.getByTestId("create-order-panel")).toBeVisible();
  const sizeInput = page.getByTestId("size-input");
  const priceInput = page.getByTestId("price-input");
  await expectUsableInput(sizeInput);
  await expectUsableInput(priceInput);
  await sizeInput.fill("0.001");
  await priceInput.fill("90000");
  await expect(sizeInput).toHaveValue("0.001");
  await expect(priceInput).toHaveValue("90000");
  await expectUsableCta(page.getByTestId("submit-order"));
  await expectDocumentWidth(page, 1000);

  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro).click();
  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.scale).click();
  // 等菜单关闭后的焦点恢复，避免它抢走下一步输入框的程序化 focus。
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toBeFocused();
  const scaleStart = page.getByTestId("scale-start-input");
  const scaleEnd = page.getByTestId("scale-end-input");
  const scaleOrders = page.getByTestId("scale-orders-input");
  await expectUsableInput(scaleStart);
  await expectUsableInput(scaleEnd);
  await expectUsableInput(scaleOrders);
  await scaleStart.fill("90000");
  await scaleEnd.fill("91000");
  await scaleOrders.fill("3");
  await expect(scaleStart).toHaveValue("90000");
  await expect(scaleEnd).toHaveValue("91000");
  await expect(scaleOrders).toHaveValue("3");
  await expectUsableCta(page.getByTestId("submit-order"));
  await expectDocumentWidth(page, 1000);

  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro).click();
  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.twap).click();
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toBeFocused();
  const twapInputs = [
    page.getByTestId("twap-days-input"),
    page.getByTestId("twap-hours-input"),
    page.getByTestId("twap-minutes-input"),
  ] as const;
  for (const input of twapInputs) {
    await expectUsableInput(input);
  }
  await twapInputs[0].fill("1");
  await twapInputs[1].fill("2");
  await twapInputs[2].fill("5");
  await expect(twapInputs[0]).toHaveValue("1");
  await expect(twapInputs[1]).toHaveValue("2");
  await expect(twapInputs[2]).toHaveValue("5");
  await expectUsableCta(page.getByTestId("submit-order"));
  await expectDocumentWidth(page, 1000);
  expect(exchangeRequestCount).toBe(0);
  fundingResponse = "empty";
  await page.goto("/en-US/trade/ETH");
  await page.getByTestId("compact-tab-funding").click();
  await expect(fundingPanel.getByTestId("funding-chart-empty")).toHaveText(
    "No funding data for this range",
  );
  await expect(fundingPanel.getByTestId("funding-chart-legend")).toBeVisible();
});
