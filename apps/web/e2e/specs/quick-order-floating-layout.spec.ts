import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";
import {
  expectBoundingBox,
  expectToolbarPointerHits,
  readTradeSettings,
  TRADE_SETTINGS_KEY,
  waitFloatingChartMounted,
} from "../quickOrderFloatingWindow";

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function contains(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

function isInsideSeed(position: unknown): boolean {
  if (typeof position !== "object" || position === null) return false;
  const { x, y } = position as Record<string, unknown>;
  return typeof x === "number" && typeof y === "number" && x < 5000 && y < 5000;
}

async function seedFloatingSettings(
  page: Page,
  layoutSide: "left" | "right",
  quickOrderFloatingPosition: { x: number; y: number },
): Promise<void> {
  await page.evaluate(
    ({ key, patch }) => {
      const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as {
        state?: Record<string, unknown>;
      };
      localStorage.setItem(
        key,
        JSON.stringify({ ...stored, state: { ...stored.state, ...patch } }),
      );
    },
    {
      key: TRADE_SETTINGS_KEY,
      patch: {
        layoutSide,
        quickOrderEnabled: true,
        quickOrderFloatingEnabled: true,
        quickOrderFloatingPosition,
      },
    },
  );
  await page.reload();
}

async function expectFloatingInsideChartClearOfOrderForm(page: Page): Promise<void> {
  const floating = await page.getByTestId("quick-order-floating-window").boundingBox();
  const chart = await page.getByTestId("trading-view-chart").boundingBox();
  const orderForm = await page.getByTestId("trade-form-panel").boundingBox();
  expectBoundingBox(floating);
  expectBoundingBox(chart);
  expectBoundingBox(orderForm);
  expect(contains(chart, floating), "浮窗应完整落在图表容器内").toBe(true);
  expect(intersects(floating, orderForm), "浮窗不得与下单区相交").toBe(false);
}

/**
 * 背景：SIGLA-1207 默认浮窗压住左侧画线按钮。
 * 场景：Order form position 左 / 右 × 1920 / 1280 视口下 Floating Quick Order 的定位基准（SIGLA-1039）。
 * 前置：确定性 HL baseline，Quick Order 浮窗开启，位置为默认图表相对坐标 `(16,46)`。
 * 动作：写入布局侧与位置后 reload 交易页。
 * 断言：顶栏 / 左栏每个可见按钮中心命中 iframe；浮窗在图表内且不盖下单区。
 * 安全/清理：仅写当前浏览器 context 的 localStorage，不发真实订单或外部写请求。
 */
for (const layoutSide of ["left", "right"] as const) {
  for (const viewport of [
    { width: 1920, height: 1170 },
    { width: 1280, height: 800 },
  ]) {
    test(`Order form ${layoutSide} · ${viewport.width}px：浮窗在图表内且不盖下单区`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto("/en-US/trade/ETH");
      await waitFloatingChartMounted(page);

      await seedFloatingSettings(page, layoutSide, { x: 16, y: 46 });
      const iframe = await waitFloatingChartMounted(page);
      await expectToolbarPointerHits(page, iframe);
      await expect(page.getByTestId("trade-form-panel")).toBeVisible();

      await expectFloatingInsideChartClearOfOrderForm(page);
    });
  }
}

/**
 * 场景：持久化位置落在图表容器外（例如在更宽的图表里拖到右下角后切 Left + 缩窗）。
 * 前置：1280×800，Order form position = left，位置 `(5000,5000)`。
 * 动作：写入设置并 reload。
 * 断言：浮窗被夹回图表内且不盖下单区；夹取结果写回 localStorage。
 * 安全/清理：仅写当前浏览器 context 的 localStorage，不发真实订单或外部写请求。
 */
test("落在图表外的持久化位置回夹到图表内并回写", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/en-US/trade/ETH");
  await waitFloatingChartMounted(page);

  await seedFloatingSettings(page, "left", { x: 5000, y: 5000 });
  await waitFloatingChartMounted(page);

  await expectFloatingInsideChartClearOfOrderForm(page);
  await expect
    .poll(async () => {
      const position = (await readTradeSettings(page))["quickOrderFloatingPosition"];
      return isInsideSeed(position);
    })
    .toBe(true);
});

/**
 * 场景：页面挂载中直接切换 Order form position（不 reload）。
 * 前置：1920×1170，Order form position = right，默认位置。
 * 动作：Trade settings → Layout → Left side，再切回 Right side。
 * 断言：每次切换后浮窗都完整在图表内、不盖下单区。
 * 安全/清理：仅写当前浏览器 context 的 localStorage，不发真实订单或外部写请求。
 */
test("运行时切换 Order form position 后浮窗仍在图表内且不盖下单区", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1170 });
  await page.goto("/en-US/trade/ETH");
  await waitFloatingChartMounted(page);
  await seedFloatingSettings(page, "right", { x: 16, y: 46 });
  await waitFloatingChartMounted(page);

  for (const side of ["Left side", "Right side"] as const) {
    await page.getByTestId("trade-settings-trigger").click();
    await page.getByTestId("trade-settings-tab-layout").click();
    const option = page.getByRole("button", { name: side });
    await option.click();
    await expect(option).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("trade-settings-tab-layout")).toHaveCount(0);

    await expectFloatingInsideChartClearOfOrderForm(page);
  }
});
