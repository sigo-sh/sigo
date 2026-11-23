import { expect, test } from "../fixtures/test";
import {
  expectBoundingBox,
  readTradeSettings,
  TRADE_SETTINGS_KEY,
  waitFloatingChartMounted,
} from "../quickOrderFloatingWindow";

/**
 * 背景：SIGLA-1207 历史存档压画线栏，折叠后不应仍保留展开栏的 52px 空带。
 * 场景：持久化位置按画线栏实际安全区自动修正。
 * 前置：1920×1170、确定性 HL baseline、v1 冲突坐标 (16,46)。
 * 动作：reload，折叠画线栏并把浮窗拖到最左，再展开画线栏。
 * 断言：历史冲突回写 x=60；折叠实际 10px 把手时可到 x=18；展开后自动回写 x=60。
 * 安全/清理：只写当前 context 的偏好存储，不发真实订单；context 自动清理。
 */
test("存档回夹与画线栏折叠 / 展开都按实际安全区回写", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1170 });
  await page.goto("/en-US/trade/ETH");
  await waitFloatingChartMounted(page);
  await page.evaluate((key) => {
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      state?: Record<string, unknown>;
    };
    localStorage.setItem(
      key,
      JSON.stringify({
        ...stored,
        version: 1,
        state: { ...stored.state, quickOrderFloatingPosition: { x: 16, y: 46 } },
      }),
    );
  }, TRADE_SETTINGS_KEY);
  await page.reload();
  const iframe = await waitFloatingChartMounted(page);
  await expect
    .poll(async () => (await readTradeSettings(page))["quickOrderFloatingPosition"])
    .toEqual({ x: 60, y: 46 });

  const toggle = iframe.contentFrame().locator('[data-name="toolbar-drawing-toggle-button"]');
  await toggle.click();
  await expect(toggle).toHaveAttribute("data-value", "collapsed");
  const handle = page.getByTestId("quick-order-floating-window").locator("button").first();
  const box = await handle.boundingBox();
  expectBoundingBox(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(0, box.y + box.height / 2);
  await page.mouse.up();
  await expect
    .poll(async () => (await readTradeSettings(page))["quickOrderFloatingPosition"])
    .toEqual({ x: 18, y: 46 });

  await toggle.click();
  await expect(toggle).not.toHaveAttribute("data-value", "collapsed");
  await expect
    .poll(async () => (await readTradeSettings(page))["quickOrderFloatingPosition"])
    .toEqual({ x: 60, y: 46 });
});
