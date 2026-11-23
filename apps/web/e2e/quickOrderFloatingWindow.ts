import type { Locator, Page } from "@playwright/test";

import { expect } from "./fixtures/test";

export const TRADE_SETTINGS_KEY = "sigla-trade-settings";

const TOOLBAR_CONTROLS = [
  '[aria-label="5 minutes"]:visible',
  '[aria-label="1 hour"]:visible',
  '[aria-label="1 day"]:visible',
  '[aria-label="Time Interval"]:visible',
  '[aria-label="Candles"]:visible',
  '[aria-label="Indicators & Strategies"]:visible',
  '[role="button"][aria-label="Quick Order settings"]:visible',
  "#drawing-toolbar button:visible",
] as const;

interface ViewportBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function expectBoundingBox(box: ViewportBox | null): asserts box is ViewportBox {
  expect(box).not.toBeNull();
}

export async function waitFloatingChartMounted(page: Page): Promise<Locator> {
  const iframe = page.getByTestId("trading-view-chart").locator("iframe");
  await expect(iframe).toBeAttached({ timeout: 60_000 });
  await expect(page.getByTestId("quick-order-floating-window")).toBeVisible({ timeout: 60_000 });
  return iframe;
}

export async function expectToolbarPointerHits(page: Page, iframe: Locator): Promise<void> {
  const frame = iframe.contentFrame();

  for (const selector of TOOLBAR_CONTROLS) {
    const controls =
      selector === "#drawing-toolbar button:visible"
        ? frame.locator(selector)
        : frame.locator(selector).first();
    await expect(controls.first()).toBeVisible();
    for (const control of await controls.all()) {
      await expectIframePointerHit(page, control);
    }
  }
}

export async function readTradeSettings(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate((key) => {
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      state?: Record<string, unknown>;
    };
    return stored.state ?? {};
  }, TRADE_SETTINGS_KEY);
}

export async function expectIframePointerHit(page: Page, control: Locator): Promise<void> {
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  expectBoundingBox(box);
  await expect
    .poll(
      () =>
        page.evaluate(
          ({ x, y }) => {
            const chartIframe = document.querySelector('[data-testid="trading-view-chart"] iframe');
            return document.elementFromPoint(x, y) === chartIframe;
          },
          { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        ),
      "控件中心应由 TradingView iframe 接收",
    )
    .toBe(true);
}
